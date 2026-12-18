from datetime import datetime, timezone, timedelta
import pytest
from app.workflows import records, schedules
from tierx_workflows.graph import validate_graph, GraphError
from tierx_workflows.triggers import next_time
from test_workflow_runtime import run, linear, node, drive, environment, Database


@pytest.mark.asyncio
async def test_context_search_append(environment):
    mongo, db = environment
    mongo.tenant.alerts.insert_many(
        [
            {"alert_id": a, "status": "OPEN", "cluster_id": "c", "verdict": "UNCHANGED"}
            for a in "abc"
        ]
    )
    mongo.tenant.clusters.insert_one(
        {"cluster_id": "c", "status": "OPEN", "alert_ids": ["a", "b", "c"]}
    )
    graph = linear(
        [
            node("entry", "entry", trigger="manual"),
            node(
                "search",
                "search_alerts",
                filter_paths={"status": "trigger.input.state"},
                limit=2,
            ),
            node("related", "search_correlations", include_members=True),
            node("append", "save_cluster_analysis", input_path="trigger.input"),
            node("end", "complete", output_path="alerts"),
        ]
    )
    root = {
        **run(validate_graph(graph)),
        "alert_id": None,
        "selection": {"clusters": ["c"], "alerts": ["a", "b"]},
        "trigger_type": "manual",
        "created_by": "operator",
        "input": {"raw_payload": {"state": "OPEN", "verdict": "INCONCLUSIVE"}},
    }
    result = await drive(mongo, db, root)
    assert result["state"] == "SUCCEEDED", result.get("error")
    assert len(result["output"]) == 3
    assert mongo.tenant.alerts.count_documents({"verdict": "UNCHANGED"}) == 3
    assert mongo.tenant.v2_jobs.find_one({"node_id": "search"})["output"]["truncated"]
    assert set(mongo.tenant.v2_cluster_analyses.distinct("cluster_id")) == {"c"}
    job = mongo.tenant.v2_jobs.find_one({"node_id": "append"})
    await records.save_cluster_analysis(
        db, root, job, {"input_path": "data"}, {"data": {}}
    )
    assert mongo.tenant.v2_cluster_analyses.count_documents({}) == 1
    assert mongo.tenant.v2_alert_analyses.count_documents({}) == 0
    cluster = mongo.tenant.clusters.find_one({})
    assert cluster["cluster_analysis_count"] == 1
    assert cluster["latest_cluster_verdict"] == "INCONCLUSIVE"


@pytest.mark.asyncio
async def test_create_alert_after_context(environment, monkeypatch):
    mongo, db = environment
    monkeypatch.setattr(records, "get_database", lambda: Database(mongo.platform))
    mongo.platform.tenants.insert_one(
        {"tenant_id": "one", "status": "ACTIVE", "allowed_source_systems": ["SPLUNK"]}
    )
    graph = linear(
        [
            node("entry", "entry", trigger="rest", create_alert=False),
            node(
                "new",
                "create_alert",
                input_path="trigger.input",
                source_system="SPLUNK",
                alert_type="demo",
            ),
            node("map", "normalization", field_mapping={"host.hostname": "host"}),
            node("end", "complete"),
        ]
    )
    root = {**run(validate_graph(graph)), "alert_id": None, "trigger_type": "rest"}
    result = await drive(mongo, db, root)
    assert result["state"] == "SUCCEEDED", result.get("error")
    assert (
        mongo.tenant.alerts.find_one()["normalized_payload"]["host.hostname"]
        == "synthetic"
    )
    assert mongo.tenant.alerts.find_one()["alert_id"] == result["alert_id"]
    assert mongo.tenant.alerts.count_documents({}) == 1


@pytest.mark.asyncio
async def test_one_run_per_current_minute(environment):
    mongo, db = environment
    when = datetime(2026, 1, 1, 10, 0, tzinfo=timezone.utc)
    graph = linear(
        [
            node(
                "entry",
                "entry",
                trigger="schedule",
                schedule_enabled=True,
                cron="* * * * *",
            ),
            node("end", "complete"),
        ]
    )
    mongo.platform.workflow_definitions.update_one(
        {"code": "root"}, {"$set": {"schedule_enabled": True, "active_revision": 1}}
    )
    mongo.tenant.v2_revisions.insert_one(
        {
            "flow_id": "workflow:root",
            "revision": 1,
            "graph": graph,
            "resources": {},
            "bundle": run(graph)["bundle"],
            "published_at": when - timedelta(hours=2),
        }
    )
    for delta in [0, 20, 600]:
        await schedules.tick(
            Database(mongo.platform),
            db,
            {"tenant_id": "one"},
            when + timedelta(seconds=delta),
        )
    assert mongo.tenant.v2_runs.count_documents({"alert_id": None}) == 2


def test_timezone_and_missing_alert():
    assert (
        next_time(
            {"cron": "0 9 * * *", "timezone": "Europe/Berlin"},
            datetime(2026, 7, 1, tzinfo=timezone.utc),
        ).hour
        == 7
    )
    with pytest.raises(GraphError):
        validate_graph(
            linear(
                [
                    node("entry", "entry", trigger="manual"),
                    node("p", "persist_analysis", input_path="vars.a"),
                    node("end", "complete"),
                ]
            )
        )


def test_dst_and_list_paths():
    from tierx_workflows.graph import value_at
    from tierx_workflows.run_context import lookup

    cfg = {"cron": "30 2 * * *", "timezone": "Europe/Berlin"}
    assert next_time(cfg, datetime(2026, 3, 29, tzinfo=timezone.utc)).day == 30
    assert next_time(cfg, datetime(2026, 10, 25, 0, 31, tzinfo=timezone.utc)).day == 26
    for read in (lookup, value_at):
        assert read({"values": [{"0": "ok"}]}, "values.0.0") == "ok"
