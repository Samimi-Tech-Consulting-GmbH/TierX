from test_workflows_v2 import setup
from app.api.v2 import run_controls


def test_alert_cluster_history_and_isolation(setup):
    client, mongo, user = setup
    client.app.include_router(run_controls.router, prefix="/api/v2")
    db = mongo.tenant_one
    db.alerts.insert_many(
        [{"alert_id": "a", "verdict": "BENIGN"}, {"alert_id": "b", "cluster_id": "c"}]
    )
    db.clusters.insert_one({"cluster_id": "c", "alert_ids": ["a"]})

    def add(key, at, **extra):
        db.v2_runs.insert_one(
            {
                "run_id": key,
                "created_at": at,
                "graph": {"format_version": "2.0"},
                "tenant_id": "one",
                "state": "SUCCEEDED",
                **extra,
            }
        )

    add("old", 1, alert_id="a")
    add("joint", 2, selection={"alerts": ["a", "b"]})
    add("nested", 3, alert_id="a", parent_run_id="old")
    add(
        "direct",
        4,
        selection={"clusters": ["c"]},
        output={"headline": "check", "password": "ignore"},
    )
    add("unrelated", 5, selection={"clusters": ["d"]})
    add("member", 6, alert_id="b")
    db.v2_alert_analyses.insert_one(
        {
            "analysis_id": "first",
            "alert_id": "a",
            "root_run_id": "old",
            "run_id": "nested",
            "result": {"verdict": "TRUE_POSITIVE"},
        }
    )
    for aid in ("a", "b"):
        db.v2_alert_analyses.insert_one(
            {
                "analysis_id": "joint" + aid,
                "alert_id": aid,
                "root_run_id": "joint",
                "result": {"headline": "check"},
            }
        )
    path = "/api/v2/tenants/one/"
    a = client.get(path + "alerts/a/investigations").json()
    assert [r["run_id"] for r in a["items"]] == ["old"]
    assert len(a["items"][0]["analyses"]) == 1
    assert a["items"][0]["analyses"][0]["result"]["verdict"] == "TRUE_POSITIVE"
    c = client.get(path + "clusters/c/investigations").json()
    assert [r["run_id"] for r in c["items"]] == ["direct"]
    assert len(c["items"][0]["analyses"]) == 1 and c["items"][0]["direct"]
    assert "ignore" not in str(c)
    assert (
        client.get(path + "clusters/c/investigations?limit=1&skip=1").json()["total"]
        == 1
    )
    assert (
        client.get(path.replace("one", "two") + "clusters/c/investigations").status_code
        == 403
    )


def test_history_limits_and_ties(setup):
    from app.services.investigation_history import history, result_view

    _, mongo, _ = setup
    db = mongo.tenant_one
    for run_id in ["a", "b"]:
        db.v2_runs.insert_one(
            {
                "tenant_id": "one",
                "run_id": run_id,
                "graph": {"format_version": "2.0"},
                "alert_id": "x",
                "created_at": 1,
            }
        )
    db.v2_alert_analyses.insert_one(
        {
            "root_run_id": "b",
            "alert_id": "x",
            "persistence_state": "DISCARDED",
            "result": {"headline": "ignored"},
        }
    )

    def page(offset):
        return history(db, "one", "alerts", {"alert_id": "x"}, offset, 1)["items"]

    assert page(0)[0]["run_id"] == "a" and not page(0)[0]["analyses"]
    assert page(1) == [] and page(2) == []
    assert "notice" in result_view({"text": "x" * 262145})
    assert result_view({"text": "readable", "prompt": "hidden"}) == {"text": "readable"}


def test_manual_cluster_membership(setup):
    client, mongo, user = setup
    client.app.include_router(run_controls.router, prefix="/api/v2")
    db = mongo.tenant_one
    db.alerts.insert_many(
        [
            {"alert_id": "a", "cluster_id": "auto", "severity": "LOW"},
            {"alert_id": "b", "severity": "HIGH"},
        ]
    )
    db.clusters.insert_one(
        {"tenant_id": "one", "cluster_id": "auto", "alert_ids": ["a"]}
    )
    base = "/api/v2/tenants/one/manual-clusters"
    created = client.post(base, json={"name": "First", "alert_ids": ["a"]})
    assert created.status_code == 201, created.text
    cid = created.json()["cluster_id"]
    assert (
        client.post(base, json={"name": "Second", "alert_ids": ["a"]}).status_code
        == 201
    )
    assert (
        len(client.get("/api/v2/tenants/one/alerts/a/memberships").json()["items"]) == 3
    )
    assert (
        client.post(base + "/auto/members", json={"alert_ids": ["b"]}).status_code
        == 404
    )
    assert (
        client.post(
            base, json={"name": "Invalid", "alert_ids": ["foreign"]}
        ).status_code
        == 404
    )
    for added in [1, 0]:
        assert (
            client.post(
                base + "/" + cid + "/members", json={"alert_ids": ["a", "b"]}
            ).json()["added"]
            == added
        )
    row = db.clusters.find_one({"cluster_id": cid})
    assert row["severity"]["max"] == "HIGH" and len(row["membership_events"]) == 2
    assert db.alerts.find_one({"alert_id": "a"})["cluster_id"] == "auto"
    assert (
        client.post(
            base.replace("one", "two"), json={"name": "x", "alert_ids": ["a"]}
        ).status_code
        == 403
    )


def test_platform_list_global_order_and_total(setup, monkeypatch):
    from types import SimpleNamespace
    from datetime import datetime, timezone
    from app.services.platform_list_service import PlatformListService as platform
    from app.services import investigation_lists

    client, _, user = setup
    client.app.include_router(run_controls.router, prefix="/api/v2")
    user.role = "PLATFORM_ADMIN"
    tenants = [SimpleNamespace(tenant_id=k, display_name=k) for k in ("one", "two")]
    monkeypatch.setattr(platform, "_active_tenants", lambda: tenants)
    monkeypatch.setattr(platform, "_database", lambda t: t.tenant_id)

    def fetch(db, tid, kind, opts, skip, limit):
        assert db == tid and skip == 0 and limit == 3
        return 2, [
            {
                "cluster_id": str(d),
                "at": datetime(2026, 1, d, tzinfo=timezone.utc),
                "tenant_id": tid,
            }
            for d in ([4, 1] if tid == "one" else [3, 2])
        ]

    monkeypatch.setattr(investigation_lists, "page", fetch)
    path = "/api/v2/tenants/_all/investigation-list/clusters?skip=1&limit=2"
    data = client.get(path).json()
    assert data["total"] == 4
    assert [r["cluster_id"] for r in data["items"]] == ["3", "2"]
    user.role = "TENANT_OPERATOR"
    assert client.get(path).status_code == 403
