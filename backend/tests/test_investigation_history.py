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
    assert [r["run_id"] for r in a["items"]] == ["joint", "old"]
    assert len(a["items"][0]["analyses"]) == 1
    assert a["items"][1]["analyses"][0]["result"]["verdict"] == "TRUE_POSITIVE"
    c = client.get(path + "clusters/c/investigations").json()
    assert [r["run_id"] for r in c["items"]] == ["member", "direct", "joint", "old"]
    assert len(c["items"][2]["analyses"]) == 2 and c["items"][1]["direct"]
    assert "ignore" not in str(c)
    assert (
        client.get(path + "clusters/c/investigations?limit=1&skip=1").json()["total"]
        == 4
    )
    assert (
        client.get(path.replace("one", "two") + "clusters/c/investigations").status_code
        == 403
    )
