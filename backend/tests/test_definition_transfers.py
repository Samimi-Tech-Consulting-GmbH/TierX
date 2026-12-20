# ruff: noqa: F811 -- pytest injects the imported setup fixture by name
import json
import os
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from test_shared_workflow_definitions import graph
from test_workflow_jira_and_controls import prepare, setup  # noqa: F401
from tierx_workflows.graph import checksum

BASE = "/api/v2/admin/workflow-definitions"
RAW = BASE + "/workflow/raw"


@pytest.fixture(params=["memory", "mongodb"])
def import_db(request, setup, monkeypatch):
    """Use a unique platform database on the CI service, never installation data."""
    from app.api.v2 import definitions

    client, mongo, _ = prepare(setup, monkeypatch)
    if request.param == "memory":
        yield client, mongo.tierx_platform
        return
    if not os.getenv("MONGO44_URL"):
        pytest.skip("Requires isolated MongoDB 4.4")
    from pymongo import MongoClient

    with MongoClient(os.environ["MONGO44_URL"], serverSelectionTimeoutMS=3000) as server:
        db = server["tierx_transfer_test_" + uuid4().hex]
        try:
            db.workflow_definitions.create_index([("kind", 1), ("code", 1)], unique=True)
            db.workflow_definitions.insert_one(mongo.tierx_platform.workflow_definitions.find_one())
            monkeypatch.setattr(definitions, "platform", lambda: db)
            yield client, db
        finally:
            server.drop_database(db.name)


def test_recover_abandoned_attempt_and_retry(import_db, monkeypatch):
    from app.api.v2 import definition_transfers as transfers

    client, db = import_db
    package = post(client, "workflow/raw/export")
    token = post(client, "import/preview", package=package)["token"]
    body = {"package": package, "token": token}
    original = transfers.checked_plan

    def crash_after_reservation(*args):
        if db.workflow_definitions.find_one({"staged": True}):
            raise RuntimeError("interrupted")
        return original(*args)

    with monkeypatch.context() as patch:
        patch.setattr(transfers, "checked_plan", crash_after_reservation)
        with pytest.raises(RuntimeError, match="interrupted"):
            post(client, "import/commit", **body)
    transfers.recover_imports(db)
    assert db.workflow_definitions.count_documents({"staged": True}) == 1
    db.workflow_imports.update_one(
        {"_id": token}, {"$set": {"created": datetime.now(UTC) - timedelta(hours=2)}}
    )
    transfers.recover_imports(db)
    assert not db.workflow_definitions.count_documents({"staged": True})
    assert post(client, "import/preview", package=package)["token"] == token
    post(client, "import/commit", **body)
    assert db.workflow_imports.find_one({"_id": token})["state"] == "complete"


def test_transient_conflict_does_not_poison_token(setup, monkeypatch):
    from app.api.v2 import definition_transfers as transfers

    client, mongo, _ = prepare(setup, monkeypatch)
    db = mongo.tierx_platform
    package = post(client, "workflow/raw/export")
    token = post(client, "import/preview", package=package)["token"]
    body = {"package": package, "token": token}
    original = transfers.checked_plan

    def transient(*args):
        result, drafts = original(*args)
        if db.workflow_definitions.find_one({"staged": True}):
            result["token"] = "changed"
        return result, drafts

    with monkeypatch.context() as patch:
        patch.setattr(transfers, "checked_plan", transient)
        assert client.post(BASE + "/import/commit", json=body).status_code == 409
    assert not db.workflow_definitions.count_documents({"staged": True})
    assert post(client, "import/commit", **body)["code"] == "raw-imported"


@pytest.mark.parametrize("config", [None, {}, {"definition_code": "other"}])
def test_unresolved_pin_cannot_float(setup, monkeypatch, config):
    client, mongo, _ = prepare(setup, monkeypatch)
    db = mongo.tierx_platform
    changes = {"provenance.pending_pins": {"pb": "original"}}
    if config is not None:
        changes["configuration.nodes"] = [{"id": "pb", "type": "playbook_call", "config": config}]
    db.workflow_definitions.update_one({"code": "raw"}, {"$set": changes})
    assert client.post(RAW + "/publish").status_code == 422
    assert db.workflow_definitions.find_one({"code": "raw"})["active_revision"] == 1


def test_duplicate_is_not_tenant_scoped_and_upload_is_bounded():
    from app.api.v2.definition_transfers import Copy, Transfer
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Copy(code="new", name="New", tenant_id="one")
    with pytest.raises(ValidationError):
        Transfer(package=" " * (24 * 1024 * 1024 + 1))


def post(client, route, **kwargs):
    result = client.post(BASE + "/" + route, json=kwargs)
    assert result.status_code == 200, result.text
    return result.json()


def publish(client, route, config, version=0):
    response = client.put(
        BASE + "/" + route,
        json={"name": route, "configuration": config, "tenant_ids": ["one"], "expected_version": version},
    )
    assert response.status_code == 200, response.text
    return post(client, route + "/publish")["revision"]


def test_recursive_and_oversized_packages_fail_closed(setup, monkeypatch):
    client, mongo, _ = prepare(setup, monkeypatch)
    package = post(client, "workflow/raw/export", revision=1)
    root = package["definitions"][0]
    root.update(
        kind="playbook",
        configuration=graph(
            {"id": "self", "type": "playbook_call", "config": {"definition_code": "raw"}},
            capabilities=["normalization"],
        ),
    )
    package["root"] = "playbook:raw@1"
    root["references"] = {"self": package["root"]}
    root["checksum"] = checksum(root["configuration"])
    for version, reason in [("test", "Recursive"), ("x" * (4 * 1024 * 1024), "4 MiB")]:
        package["tierx_version"] = version
        package.pop("checksum")
        package["checksum"] = checksum(package)
        response = client.post(BASE + "/import/preview", json={"package": package})
        assert response.status_code == 422 and reason in response.text
    assert not mongo.tierx_platform.workflow_imports.count_documents({})


def test_new_drafts_only_and_receipt(setup, monkeypatch):
    client, mongo, user = prepare(setup, monkeypatch)
    package = post(client, "workflow/raw/export", revision=1)
    assert "tenant_ids" not in str(package) and "token_hash" not in str(package)
    body = {"package": json.dumps(package)}
    preview = post(client, "import/preview", **body)
    body["token"] = preview["token"]
    result = post(client, "import/commit", **body)
    assert post(client, "import/commit", **body) == result
    assert result["code"] == "raw-imported" and not result["tenant_ids"]
    assert "active_revision" not in result
    assert not mongo.tierx_platform.workflow_entries.find_one({"code": result["code"]})
    copy = post(client, "workflow/raw/duplicate", code="copy", name="Copy", revision=1)
    assert copy["configuration"] == result["configuration"] and not copy["tenant_ids"]
    assert client.post(RAW + "/duplicate", json={"code": "copy", "name": "Copy"}).status_code == 409
    user.role = "TENANT_ADMIN"
    for path in ["workflow/raw/export", "workflow/raw/duplicate", "import/preview", "import/commit"]:
        assert client.post(BASE + "/" + path, json=body).status_code == 403


@pytest.mark.parametrize("mode", ["static", "model", "model_only"])
def test_historical_router_reconciliation(setup, monkeypatch, mode):
    client, mongo, _ = prepare(setup, monkeypatch)
    db = mongo.tierx_platform
    db.v2_llm_profiles.insert_one(
        {
            "profile_code": "local",
            "enabled": True,
            "tested": True,
            "tenant_ids": ["one"],
            "credentials": "PRIVATE",
        }
    )
    child = graph(capabilities=["normalization"])
    publish(client, "playbook/pb", child)
    route = {
        "mode": mode,
        "mappings": {"a": "pb"},
        "candidates": ["pb"],
        "fallback": "pb",
        "profile_code": "local",
    }
    root = graph(
        {"id": "map", "type": "normalization", "config": {"field_mapping": {"host.name": "host"}}},
        {"id": "route", "type": "playbook_selector", "config": route},
    )
    publish(client, "workflow/router", root)
    child["nodes"][0]["position"] = {"x": 1, "y": 2}
    publish(client, "playbook/pb", child, 1)
    package = post(client, "workflow/router/export", revision=1)
    assert "PRIVATE" not in str(package)
    assert len(package["definitions"]) == 2 and package["definitions"][1]["revision"] == 1
    preview = post(client, "import/preview", package=package)
    assert preview["actions"][0]["revision"] == 2
    child["nodes"][0]["config"]["source_system"] = "SPLUNK"
    publish(client, "playbook/pb", child, 2)
    assert (
        client.post(BASE + "/import/commit", json={"package": package, "token": preview["token"]}).status_code
        == 409
    )
    preview = post(client, "import/preview", package=package)
    result = post(client, "import/commit", package=package, token=preview["token"])
    config = result["configuration"]["nodes"][2]["config"]
    assert config["fallback"] == "pb-imported"
    if mode != "model_only":
        assert config["mappings"]["a"] == "pb-imported"
    if mode != "static":
        assert config["candidates"] == ["pb-imported"]
    assert post(client, "import/preview", package=package)["actions"][0]["action"] == "reuse"


def test_invalid_package(setup, monkeypatch):
    client, _, _ = prepare(setup, monkeypatch)
    package = post(client, "workflow/raw/export")
    for key, value in [("root", "nope"), ("checksum", "nope"), ("format_version", "99")]:
        bad = {**package, key: value}
        assert client.post(BASE + "/import/preview", json={"package": bad}).status_code == 422
    bad = deepcopy(package)
    bad["definitions"][0]["references"]["foo"] = bad["root"]
    bad.pop("checksum")
    bad["checksum"] = checksum(bad)
    assert client.post(BASE + "/import/preview", json={"package": bad}).status_code == 422


def test_isolated_transfer_and_debug(setup, monkeypatch):
    import os
    import subprocess
    import sys
    from pathlib import Path

    import mongomock
    from app.api.v2 import workflows
    from bson import json_util

    client, source, _ = prepare(setup, monkeypatch)
    destination = mongomock.MongoClient(tz_aware=True)
    for mongo, code in [(source, "source-model"), (destination, "destination-model")]:
        profile = {
            "profile_code": code,
            "enabled": True,
            "tested": True,
            "revision": 1,
            "provider": "ollama",
            "model": "synthetic",
            "base_url": "http://model.invalid",
            "tool_mode": "native",
            "tenant_ids": ["one"],
        }
        mongo.tierx_platform.v2_llm_profiles.insert_one(dict(profile))
        mongo.tierx_platform.v2_llm_profile_revisions.insert_one(dict(profile))
    publish(
        client, "agent/investigator", {"profile_code": "source-model", "prompt": "Return a synthetic result."}
    )
    publish(
        client,
        "playbook/pb",
        graph(
            {"id": "analyze", "type": "agent", "config": {"definition_code": "investigator", "revision": 1}},
            capabilities=["normalization"],
        ),
    )
    publish(
        client,
        "workflow/root",
        graph(
            {"id": "map", "type": "normalization", "config": {"field_mapping": {"host.name": "host"}}},
            {"id": "save", "type": "set_variables", "config": {"assignments": {"flag": {"value": True}}}},
            {
                "id": "route",
                "type": "playbook_selector",
                "config": {"mode": "static", "mappings": {}, "fallback": "pb"},
            },
        ),
    )
    package = post(client, "workflow/root/export", revision=1)
    monkeypatch.setattr(
        workflows.DatabaseManager, "get_tenant_database", staticmethod(lambda name: destination[name])
    )
    request = {"package": package, "tenant_ids": ["one"]}
    assert post(client, "import/preview", **request)["missing"] == ["profile:source-model"]
    request["mappings"] = {"profile:source-model": "profile:destination-model"}
    preview = post(client, "import/preview", **request)
    assert not preview["missing"]
    post(client, "import/commit", **request, token=preview["token"])
    assert client.post(BASE + "/playbook/pb/publish").status_code == 422
    destination.tierx_platform.workflow_publication_sequences.insert_one(
        {"_id": "agent:investigator", "value": 4}
    )
    for action in preview["actions"]:
        post(client, action["kind"] + "/" + action["code"] + "/publish")
    local = destination.tierx_platform.workflow_definitions.find_one({"code": "pb"})
    assert local["configuration"]["nodes"][1]["config"]["revision"] == 5
    assert [a["action"] for a in post(client, "import/preview", **request)["actions"]] == [
        "reuse",
        "reuse",
        "create",
    ]
    assert destination.tierx_platform.workflow_entries.count_documents({}) == 0
    pytest.importorskip("motor", reason="Install pipeline requirements for runtime acceptance")
    pipeline = Path(__file__).resolve().parents[2] / "pipeline"
    paths = []
    for mongo in (source, destination):
        monkeypatch.setattr(
            workflows.DatabaseManager, "get_tenant_database", staticmethod(lambda name, db=mongo: db[name])
        )
        data = {
            k: list(mongo.tierx_platform[k].find({}))
            for k in ("workflow_definitions", "v2_llm_profiles", "v2_llm_profile_revisions")
        }
        data["bundle"] = mongo.tenant_one.v2_revisions.find_one({"flow_id": "workflow:root"})["bundle"]
        process = subprocess.run(
            [sys.executable, "tests/transfer_runtime_fixture.py"],
            cwd=pipeline,
            env={**os.environ, "PYTHONPATH": "."},
            text=True,
            input=json_util.dumps(data),
            capture_output=True,
            timeout=30,
            check=False,
        )
        assert not process.returncode, process.stderr
        for collection, docs in json_util.loads(process.stdout).items():
            mongo.tenant_one[collection].insert_many(docs)
        path = []
        for record in mongo.tenant_one.v2_runs.find({}):
            debug = client.get("/api/v2/tenants/one/runs/" + record["run_id"]).json()
            path.append([(n["node_id"], n["state"]) for n in debug["nodes"]])
        paths.append(path)
    assert len(paths[0]) == 3 and paths[0] == paths[1]


@pytest.mark.parametrize("background", [True, False])
def test_interrupted_commit_resumes_without_exposing_staged_rows(setup, monkeypatch, background):
    client, mongo, _ = prepare(setup, monkeypatch)
    package = post(client, "workflow/raw/export")
    preview = post(client, "import/preview", package=package)
    request = {"package": package, "token": preview["token"]}
    definitions = mongo.tierx_platform.workflow_definitions
    with monkeypatch.context() as patch:

        def interrupted(*args, **kwargs):
            raise RuntimeError("interrupted")

        patch.setattr(definitions, "update_many", interrupted)
        with pytest.raises(RuntimeError, match="interrupted"):
            post(client, "import/commit", **request)
    assert len(client.get(BASE).json()["items"]) == 1
    if background:
        from app.api.v2.definition_transfers import recover_imports

        mongo.tierx_platform.workflow_imports.update_one(
            {"_id": preview["token"]}, {"$set": {"created": datetime.now(UTC) - timedelta(hours=2)}}
        )
        recover_imports(mongo.tierx_platform)
        assert len(client.get(BASE).json()["items"]) == 2
    post(client, "import/commit", **request)
    assert len(client.get(BASE).json()["items"]) == 2
    assert client.post(BASE + "/workflow/raw-imported/publish").status_code == 422


def test_tool_allowlist_rewrite_and_revocation(setup, monkeypatch):
    client, mongo, _ = prepare(setup, monkeypatch)
    db = mongo.tierx_platform
    db.v2_llm_profiles.insert_one(
        {
            "profile_code": "local",
            "enabled": True,
            "tested": True,
            "tenant_ids": ["one"],
            "tool_mode": "native",
        }
    )
    for code in ("assets", "local-assets"):
        db.v2_connectors.insert_one(
            {
                "connector_code": code,
                "enabled": True,
                "tenant_ids": ["one"],
                "tools": [{"name": "lookup"}],
                "credentials": "NEVER_SERIALIZE",
            }
        )
    publish(client, "playbook/helper", graph(capabilities=["normalization"]))
    publish(
        client,
        "agent/helper",
        {"profile_code": "local", "prompt": "Test", "tools": ["playbook:helper", "connector:assets:lookup"]},
    )
    publish(
        client,
        "playbook/main",
        graph(
            {"id": "agent", "type": "agent", "config": {"definition_code": "helper"}},
            capabilities=["normalization"],
        ),
    )
    package = post(client, "playbook/main/export", revision=1)
    assert "NEVER_SERIALIZE" not in str(package)
    request = {
        "package": package,
        "tenant_ids": ["one"],
        "mappings": {"connector:assets:lookup": "connector:local-assets:lookup"},
    }
    preview = post(client, "import/preview", **request)
    assert [a["action"] for a in preview["actions"]] == ["reuse", "create", "create"]
    db.v2_connectors.update_one({"connector_code": "local-assets"}, {"$set": {"tenant_ids": []}})
    assert (
        client.post(BASE + "/import/commit", json={**request, "token": preview["token"]}).status_code == 409
    )
    assert client.post(BASE + "/import/preview", json=request).status_code == 422


def test_concurrent_commit_reuses_receipt(import_db):
    from concurrent.futures import ThreadPoolExecutor

    client, db = import_db
    package = post(client, "workflow/raw/export")
    token = post(client, "import/preview", package=package)["token"]
    with ThreadPoolExecutor(4) as pool:
        results = list(
            pool.map(lambda _: post(client, "import/commit", package=package, token=token), range(4))
        )
    assert all(r == results[0] for r in results)
    assert db.workflow_definitions.count_documents({"import_id": token}) == 1

def test_deleted_receipt_requires_fresh_code(import_db):
    client, db = import_db
    package = post(client, "workflow/raw/export")
    token = post(client, "import/preview", package=package)["token"]
    body = {"package": package, "token": token}
    first = post(client, "import/commit", **body)
    assert client.delete(BASE + "/workflow/" + first["code"]).status_code == 204
    assert client.post(BASE + "/import/commit", json=body).status_code == 409
    refreshed = post(client, "import/preview", package=package)
    assert refreshed["token"] != token
    second = post(client, "import/commit", package=package, token=refreshed["token"])
    assert second["code"] != first["code"]


def test_recovery_cannot_discard_renewed_attempt(import_db):
    from app.api.v2.definition_transfers import discard_staging

    _, db = import_db
    attempt = {"_id": "stale-read", "attempt": "one"}
    cutoff = datetime.now(UTC) - timedelta(hours=1)
    db.workflow_imports.insert_one({**attempt, "state": "staging", "created": cutoff - timedelta(hours=1)})
    db.workflow_imports.update_one(attempt, {"$set": {"created": datetime.now(UTC)}})
    discard_staging(db, attempt, cutoff=cutoff)
    assert db.workflow_imports.find_one(attempt)["state"] == "staging"


@pytest.mark.parametrize("field,expected", [("enabled", 404), ("tenant_ids", 422)])
def test_malformed_publish_fails_closed(setup, monkeypatch, field, expected):
    client, mongo, _ = prepare(setup, monkeypatch)
    mongo.tierx_platform.workflow_definitions.update_one({"code": "raw"}, {"$unset": {field: ""}})
    assert client.post(RAW + "/publish").status_code == expected

