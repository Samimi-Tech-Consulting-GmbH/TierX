import base64

import httpx

from app.api.v2 import jira_direct, workflows
from test_workflows_v2 import setup
from tierx_workflows.jira_direct import decrypt


CLOUD = "00000000-0000-0000-0000-000000000001"
BASE = "/api/v2/admin/jira-direct-connections"
KEY = base64.urlsafe_b64encode(b"r" * 32).decode()


def test_admin_connection_encryption_rotation_and_read_only_check(setup, monkeypatch):
    client, mongo, user = setup
    client.app.include_router(jira_direct.router, prefix="/api/v2")
    monkeypatch.setattr(jira_direct, "env_value", lambda _: KEY)
    body = {"name": "Lab Jira", "cloud_id": CLOUD, "project_keys": ["LAB"], "tenant_ids": ["one"],
            "token": "synthetic-token"}
    assert client.put(BASE + "/lab", json=body).status_code == 403
    assert client.get(BASE).status_code == 403
    user.role = "PLATFORM_ADMIN"
    response = client.put(BASE + "/lab", json=body)
    assert response.status_code == 200 and "token" not in response.text
    assert "synthetic-token" not in client.get(BASE).text
    database = mongo.tierx_platform.workflow_jira_direct_connections
    row = database.find_one({})
    assert "synthetic-token" not in str(row) and decrypt(row, KEY) == "synthetic-token"
    assert client.put(BASE + "/lab", json=body).status_code == 409
    rotated = {**body, "token": "rotated-fixture", "expected_revision": 1}
    assert client.put(BASE + "/lab", json={**rotated, "cloud_id": CLOUD[:-1] + "2"}).status_code == 422
    assert client.put(BASE + "/lab", json=rotated).status_code == 200
    assert decrypt(database.find_one({}), KEY) == "rotated-fixture"
    invalid = client.put(BASE + "/lab", json={**body, "token": {"unexpected": "must-not-echo"}})
    assert invalid.status_code == 422 and "must-not-echo" not in invalid.text

    def request_handler(request):
        assert request.method == "GET"
        assert request.url.host == "api.atlassian.com"
        assert request.url.path.endswith("/mypermissions")
        assert request.headers["authorization"] == "Bearer rotated-fixture"
        return httpx.Response(200, json={"permissions": {key: {"havePermission": True}
            for key in ["BROWSE_PROJECTS", "ADD_COMMENTS"]}})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(jira_direct.httpx, "AsyncClient", lambda **kwargs: real_client(
        transport=httpx.MockTransport(request_handler), **kwargs))
    assert client.post(BASE + "/lab/test").json() == {"ok": True, "project_key": "LAB"}
    updated = {key: value for key, value in body.items() if key != "token"}
    assert client.put(BASE + "/lab", json={**updated, "enabled": False, "expected_revision": 2}).status_code == 200
    assert client.post(BASE + "/lab/test").status_code == 404


def test_jira_direct_resource_is_tenant_scoped_and_secret_free(setup):
    _, mongo, _ = setup
    mongo.tierx_platform.workflow_jira_direct_connections.insert_one({
        "_id": "lab", "enabled": True, "cloud_id": CLOUD, "project_keys": ["LAB"],
        "revision": 3, "tenant_ids": ["one"], "credentials": {"secret": "never-pin"},
    })
    graph = {"nodes": [{"id": "comment", "type": "jira_add_comment", "config": {"connection_code": "lab"}}]}
    pinned = workflows.resources(mongo.tenant_one, graph, "one")["jira_direct"]
    assert pinned == {"lab": {"cloud_id": CLOUD, "project_keys": ["LAB"], "revision": 3}}
    import pytest
    from fastapi import HTTPException
    with pytest.raises(HTTPException, match="Resource not found"):
        workflows.resources(mongo.tenant_one, graph, "other")


def test_debug_context_shows_provenance_without_internal_fields(setup):
    client, mongo, _ = setup
    db = mongo.tenant_one
    db.v2_runs.insert_one({
        "run_id": "r", "alert_id": "a", "resources": {}, "inherited_variables": {"never_return_directly": True},
        "source_reference": {"type": "JIRA", "issue_id": "8", "issue_key": "LAB-8", "project_key": "LAB"},
        "graph": {"format_version": "2.0", "nodes": [
            {"id": "set", "type": "set_variables",
             "config": {"assignments": {"literal": {"value": "graph-literal-not-in-debug"}}}},
            {"id": "comment", "type": "jira_add_comment", "config": {}},
        ]},
    })
    db.v2_jobs.insert_one({"job_id": "job", "run_id": "r", "node_id": "set", "state": "SUCCEEDED",
        "run_variables": {"issue": {"value": "8", "node_id": "entry"}},
        "variable_writes": {"result": {"value": {"api_key": "hidden", "code": "sample"}, "node_id": "set"}}})
    db.v2_jobs.insert_one({"job_id": "feedback", "run_id": "r", "node_id": "comment", "state": "SUCCEEDED",
        "run_variables": {"issue": {"value": "8", "node_id": "entry"},
                          "result": {"value": {"code": "sample"}, "node_id": "set"}}})
    db.v2_jira_comment_deliveries.insert_one({"run_id": "r", "job_id": "comment",
        "issue": "8", "state": "DELIVERED", "comment_id": "12", "duration_ms": 38})
    response = client.get("/api/v2/tenants/one/runs/r")
    assert response.status_code == 200
    run = response.json()
    assert run["run_context"]["trigger"]["jira"]["issue_key"] == "LAB-8"
    snapshot = run["nodes"][0]["run_context"]["value"]
    assert snapshot["variables"] == [{"name": "issue", "value": "8", "node_id": "entry"}]
    assert snapshot["writes"][0]["value"] == {"api_key": "[REDACTED]", "code": "sample"}
    receiver = next(job for job in run["nodes"] if job["node_id"] == "comment")
    assert receiver["run_context"]["value"]["variables"][1] == {
        "name": "result", "value": {"code": "sample"}, "node_id": "set",
    }
    for private in ("inherited_variables", "variable_writes", "graph-literal-not-in-debug", "hidden"):
        assert private not in response.text
    assert run["jira_comment_deliveries"][0]["comment_id"] == "12"
