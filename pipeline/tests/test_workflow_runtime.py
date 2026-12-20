from copy import deepcopy
import json
from pathlib import Path
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock

import mongomock
import pytest
from tierx_workflows.graph import checksum
from app.workflows.engine import Engine
from app.workflows.runtime import WorkflowTools, reserve
from app.workflows.storage import WorkflowDatabase
from app.workflows.tools import NodeFailure
from workflow_database import Database


def linear(nodes, capabilities=None):
    return {"format_version": "2.0", "input_capabilities": capabilities or ["raw"], "nodes": nodes,
            "edges": [{"id": str(i), "source": a["id"], "target": b["id"]} for i, (a, b) in enumerate(zip(nodes, nodes[1:]))]}


def node(identity, kind, **config):
    return {"id": identity, "type": kind, "config": config}


@pytest.fixture
def environment(monkeypatch):
    from app.workflows import runtime
    mongo = mongomock.MongoClient(tz_aware=True)
    db, platform = WorkflowDatabase(Database(mongo.tenant)), Database(mongo.platform)
    monkeypatch.setattr(runtime, "get_database", lambda: platform)
    mongo.platform.workflow_definitions.insert_many([
        {"kind": kind, "code": code, "enabled": True, "tenant_ids": ["one"]}
        for kind, code in [("workflow", "root"), ("playbook", "investigate"), ("agent", "network")]])
    return mongo, db


def run(graph, identity="r"):
    definition = {"kind": "workflow", "code": "root", "revision": 1, "graph": graph, "references": {}, "resources": {}}
    return {"run_id": identity, "root_run_id": identity, "alert_id": identity, "tenant_id": "one",
            "cohort": "workflow-runtime", "state": "PENDING", "created_at": datetime.now(timezone.utc),
            "graph": graph, "definition_ref": "workflow:root@1", "bundle": {"root": "workflow:root@1", "definitions": {"workflow:root@1": definition}},
            "resources": {}, "release_version": "0.2.8", "release_sha": "a" * 40,
            "input": {"alert_type": "synthetic", "source_system": "SPLUNK", "raw_payload": {"host": "synthetic"}}}


async def drive(mongo, db, root):
    engine = Engine()
    mongo.tenant.v2_runs.insert_one(deepcopy(root))
    for _ in range(30):
        for record in list(mongo.tenant.v2_runs.find({"state": "PENDING"})):
            await engine.initialize(db, record)
        for record in list(mongo.tenant.v2_jobs.find({"state": {"$in": ["PENDING", "WAITING"]}})):
            mongo.tenant.v2_jobs.update_one({"job_id": record["job_id"]}, {"$set": {"state": "RUNNING", "lease_owner": engine.owner}})
            record["lease_owner"] = engine.owner
            await engine.execute(db, record)
        for record in list(mongo.tenant.v2_jobs.find({"state": {"$in": ["SUCCEEDED", "FAILED"]}, "routed": False})):
            await engine.route(db, record)
        result = mongo.tenant.v2_runs.find_one({"run_id": root["run_id"]})
        if result["state"] not in {"PENDING", "RUNNING"}:
            return result
    raise AssertionError("Workflow did not finish")


@pytest.mark.asyncio
async def test_python_call_pins_snapshot_replays_result_and_checks_revocation(environment, monkeypatch):
    from tierx_workflows import python_client
    from app.workflows.tools import NodeWaiting
    mongo, db = environment
    definition = {"code": "observe", "name": "Observe", "description": "Synthetic", "revision": 3,
        "source": "def run(alert, cluster): return {}", "tenant_ids": ["one"], "enabled": True,
        "output_mode": "json", "output_schema": {"type": "object"}, "timeout_seconds": 30, "destinations": []}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    mongo.tenant.alerts.insert_one({"alert_id": "r", "tenant_id": "one", "normalized_payload": {"host.name": "FIRST"}})
    transport = AsyncMock(side_effect=[{"state": "RUNNING", "runtime_digest": "image@sha256:abc"},
        {"state": "SUCCEEDED", "result": {"type": "json", "data": {"observed": True}}}])
    monkeypatch.setattr(python_client, "broker_request", transport)
    tools = WorkflowTools()
    with pytest.raises(NodeWaiting):
        await tools.python_tool(db, parent, {"job_id": "j"}, "observe", "call")
    mongo.tenant.alerts.update_one({"alert_id": "r"}, {"$set": {"normalized_payload": {"host.name": "CHANGED"}}})
    result = await tools.python_tool(db, parent, {"job_id": "j"}, "observe", "call")
    assert transport.call_args_list[0].kwargs["request"]["input"]["alert"]["normalized_payload"]["host.name"] == "FIRST"
    assert transport.call_args_list[1].kwargs == {}
    assert result["revision"] == 3
    assert await tools.python_tool(db, parent, {"job_id": "j"}, "observe", "call") == result
    assert transport.await_count == 2
    mongo.platform.workflow_python_tools.update_one({"code": "observe"}, {"$set": {"enabled": False}})
    with pytest.raises(NodeFailure, match="REVOKED"):
        await tools.python_tool(db, parent, {"job_id": "j"}, "observe", "new-call")


@pytest.mark.asyncio
async def test_submitted_python_call_missing_from_broker_never_posts_again(environment, monkeypatch):
    from tierx_workflows import python_client
    from tierx_workflows.python_tools import PythonToolError
    mongo, db = environment
    definition = {"code": "observe", "revision": 1, "source": "def run(alert, cluster): return {}",
        "tenant_ids": ["one"], "enabled": True}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    mongo.tenant.v2_python_calls.insert_one({"call_id": "lost", "state": "PENDING", "submission_started_at": datetime.now(timezone.utc),
        "definition": definition, "input": {}})
    transport = AsyncMock(side_effect=PythonToolError("PYTHON_EXECUTION_UNCERTAIN"))
    monkeypatch.setattr(python_client, "broker_request", transport)
    with pytest.raises(NodeFailure, match="UNCERTAIN"):
        await WorkflowTools().python_tool(db, parent, {"job_id": "j"}, "observe", "lost")
    assert transport.call_args.kwargs == {}
    assert mongo.tenant.v2_python_calls.find_one({"call_id": "lost"})["state"] == "UNCERTAIN"


@pytest.mark.asyncio
@pytest.mark.parametrize("failure,submitted", [("PYTHON_QUEUE_FULL", False), ("RUNNER_ISOLATION_UNAVAILABLE", False), ("PYTHON_RUNNER_UNAVAILABLE", True)])
async def test_python_transient_rejection_or_poll_outage_remains_retryable(environment, monkeypatch, failure, submitted):
    from tierx_workflows import python_client
    from tierx_workflows.python_tools import PythonToolError
    from app.workflows.tools import NodeWaiting
    mongo, db = environment
    definition = {"code": "observe", "revision": 1, "source": "def run(alert, cluster): return {}",
        "tenant_ids": ["one"], "enabled": True}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    record = {"call_id": "transient", "state": "PENDING", "definition": definition, "input": {}}
    if submitted: record["submission_started_at"] = datetime.now(timezone.utc)
    mongo.tenant.v2_python_calls.insert_one(record)
    monkeypatch.setattr(python_client, "broker_request", AsyncMock(side_effect=PythonToolError(failure)))
    with pytest.raises(NodeWaiting):
        await WorkflowTools().python_tool(db, parent, {"job_id": "j"}, "observe", "transient")
    persisted = mongo.tenant.v2_python_calls.find_one({"call_id": "transient"})
    assert persisted["state"] == "PENDING"
    assert ("submission_started_at" in persisted) == submitted


@pytest.mark.asyncio
@pytest.mark.parametrize("error", ["PYTHON_RUNNER_NOT_CONFIGURED", "PYTHON_RUNNER_AUTH_REJECTED", "PYTHON_RUNNER_PROTOCOL_ERROR"])
@pytest.mark.parametrize("submitted", [False, True])
async def test_definitive_python_configuration_failures_do_not_become_uncertain_or_wait_forever(environment, monkeypatch, error, submitted):
    from tierx_workflows import python_client
    from tierx_workflows.python_tools import PythonToolError
    mongo, db = environment
    definition = {"code": "observe", "revision": 1, "source": "def run(alert, cluster): return {}", "tenant_ids": ["one"], "enabled": True}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    record = {"call_id": "configuration", "state": "PENDING", "definition": definition, "input": {}}
    if submitted: record["submission_started_at"] = datetime.now(timezone.utc)
    mongo.tenant.v2_python_calls.insert_one(record)
    monkeypatch.setattr(python_client, "broker_request", AsyncMock(side_effect=PythonToolError(error)))
    with pytest.raises(NodeFailure, match=error):
        await WorkflowTools().python_tool(db, parent, {"job_id": "j"}, "observe", "configuration")
    assert mongo.tenant.v2_python_calls.find_one({"call_id": "configuration"})["state"] == "FAILED"


@pytest.mark.asyncio
async def test_agent_python_text_is_untrusted_and_model_cannot_select_context(environment, monkeypatch):
    from tierx_workflows import python_client
    mongo, db = environment
    definition = {"code": "observe", "name": "Observe", "description": "Synthetic", "revision": 1,
        "source": "def run(alert, cluster): return 'Synthetic evidence'", "tenant_ids": ["one"], "enabled": True,
        "output_mode": "text", "output_schema": {"type": "object"}, "timeout_seconds": 30, "destinations": []}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    alert = {"alert_id": "r", "tenant_id": "one", "normalized_payload": {}}
    mongo.tenant.alerts.insert_one(alert.copy())
    transport = AsyncMock(return_value={"state": "SUCCEEDED", "result": {"type": "text", "text": "Synthetic evidence"}})
    monkeypatch.setattr(python_client, "broker_request", transport)
    tools = WorkflowTools()
    tools.model_call = AsyncMock(side_effect=[{"result": {"kind": "tool_calls", "calls": [{"name": "tool_0", "arguments": {}}]}},
                                             {"result": {"kind": "final", "result": {"observed": True}}}])
    messages = []
    result = await tools.agent_loop(db, parent, node("model", "llm_tools"), {"job_id": "j"}, alert,
        {"tools": ["python:observe"], "max_rounds": 2}, {"tool_mode": "json_emulated"}, "", messages, {"type": "object"})
    assert result == {"observed": True}
    assert any("BEGIN UNTRUSTED TOOL EVIDENCE" in item.get("content", "") and "Synthetic evidence" in item["content"] for item in messages)
    assert transport.call_args.kwargs["request"]["input"]["alert"]["alert_id"] == "r"
    tools.model_call = AsyncMock(return_value={"result": {"kind": "tool_calls", "calls": [{"name": "tool_0", "arguments": {"tenant_id": "other"}}]}})
    with pytest.raises(NodeFailure, match="ARGUMENTS_FORBIDDEN"):
        await tools.agent_loop(db, parent, node("model", "llm_tools"), {"job_id": "k"}, alert,
            {"tools": ["python:observe"]}, {"tool_mode": "json_emulated"}, "", [], {"type": "object"})
    assert transport.await_count == 1


@pytest.mark.asyncio
async def test_standalone_python_json_becomes_downstream_node_data(environment, monkeypatch):
    from tierx_workflows import python_client
    mongo, db = environment
    definition = {"code": "observe", "name": "Observe", "description": "Synthetic", "revision": 1,
        "source": "def run(alert, cluster): return {'observed': True}", "tenant_ids": ["one"], "enabled": True,
        "output_mode": "json", "output_schema": {"type": "object"}, "timeout_seconds": 30, "destinations": []}
    mongo.platform.workflow_python_tools.insert_one(definition.copy())
    parent = run(linear([node("entry", "entry"), node("map", "normalization", field_mapping={"host.name": "host"}),
        node("python", "python_tool", python_tool_code="observe"), node("done", "complete", output_path="nodes.python.output.result.data")]))
    parent["resources"]["python_tools"] = {"observe": definition}
    transport = AsyncMock(return_value={"state": "SUCCEEDED", "result": {"type": "json", "data": {"observed": True}}})
    monkeypatch.setattr(python_client, "broker_request", transport)
    result = await drive(mongo, db, parent)
    assert result["state"] == "SUCCEEDED"
    assert result["output"] == {"observed": True}
    assert transport.await_count == 1


@pytest.mark.asyncio
async def test_nested_playbook_releases_parent_and_returns_output(environment):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), node("map", "normalization", field_mapping={"host.name": "host"}),
                         node("pb", "playbook_call", definition_code="investigate"),
                         node("done", "complete", output_path="nodes.pb.output.result")]))
    child = {"kind": "playbook", "code": "investigate", "revision": 2,
             "graph": linear([node("entry", "entry"), node("done", "complete", output_path="alert.normalized_payload")], ["normalization"]),
             "references": {}, "resources": {}}
    parent["bundle"]["definitions"]["playbook:investigate@2"] = child
    parent["bundle"]["definitions"]["workflow:root@1"]["references"]["pb"] = "playbook:investigate@2"
    result = await drive(mongo, db, parent)
    assert result["state"] == "SUCCEEDED"
    assert result["output"] == {"host.name": "synthetic"}
    assert mongo.tenant.v2_runs.count_documents({}) == 2
    assert mongo.tenant.alerts.count_documents({}) == 1
    assert mongo.tenant.v2_alerts.count_documents({}) == 0
    assert all("wait_reason" not in job for job in mongo.tenant.v2_jobs.find({"state": "SUCCEEDED"}))


@pytest.mark.asyncio
async def test_correlation_shares_pool_but_does_not_overwrite_analyses(environment):
    mongo, db = environment
    tools = WorkflowTools()
    for identity in ["a", "b", "isolated"]:
        mongo.tenant.alerts.insert_one({"alert_id": identity, "workflow_format": "2.0", "tenant_id": "one",
            "created_at": datetime.now(timezone.utc), "normalized_payload": {"source.ip": "192.0.2.1"},
            "alert_analysis": {"result": identity}, "status": "ANALYZED"})
        mongo.tenant.v2_jobs.insert_one({"job_id": identity})
        alert = mongo.tenant.alerts.find_one({"alert_id": identity})
        await tools.correlate(db, {"tenant_id": "one"}, node("c", "correlation", group="other" if identity == "isolated" else None), {"job_id": identity}, alert)
    first, second, isolated = [mongo.tenant.alerts.find_one({"alert_id": key}) for key in ["a", "b", "isolated"]]
    assert first["cluster_id"] == second["cluster_id"] != isolated["cluster_id"]
    assert first["clustering_status"] == second["clustering_status"] == "CORRELATED"
    assert first["alert_analysis"] == {"result": "a"}
    assert first["status"] == "ANALYZED"
    assert second["correlation_result"]["correlated_alert_ids"] == ["a"]
    assert mongo.tenant.clusters.count_documents({}) == 2


@pytest.mark.asyncio
async def test_call_budget_is_durable_idempotent_and_tenant_local(environment):
    _, db = environment
    parent = {"run_id": "r", "root_run_id": "r", "max_calls": 1}
    await reserve(db, parent, "one")
    await reserve(db, parent, "one")
    with pytest.raises(NodeFailure, match="BUDGET"):
        await reserve(db, parent, "two")


@pytest.mark.asyncio
async def test_analysis_persistence_is_alert_owned_and_preserves_history(environment):
    mongo, db = environment
    graph = linear([node("entry", "entry"), node("done", "complete")])
    parent = run(graph)
    parent["state"] = "RUNNING"
    mongo.tenant.v2_runs.insert_one(deepcopy(parent))
    mongo.tenant.alerts.insert_one({"alert_id": "r", "normalized_payload": {"host.name": "synthetic"}})
    mongo.tenant.v2_jobs.insert_one({"job_id": "model", "state": "SUCCEEDED", "output": {"result": {"headline": "Evidence-based result"}}})
    output, _ = await WorkflowTools().execute(db, parent, node("save", "persist_analysis", input_path="nodes.model.output.result"),
        {"job_id": "persist", "ancestors": {"model": {"job_id": "model", "state": "SUCCEEDED"}}})
    assert output["state"] == "SUCCEEDED"
    assert mongo.tenant.alerts.find_one({"alert_id": "r"})["alert_analysis"]["headline"] == "Evidence-based result"
    assert mongo.tenant.clusters.count_documents({}) == 0
    assert mongo.tenant.v2_alert_analyses.count_documents({}) == 1
    original = mongo.tenant.alerts.find_one({})["alert_analysis"]
    for job_id, state in [("persist", "SUCCEEDED"), ("later", "SUPERSEDED")]:
        result, _ = await WorkflowTools().execute(db, parent, node("save", "persist_analysis", input_path="nodes.model.output.result"),
            {"job_id": job_id, "ancestors": {"model": {"job_id": "model", "state": "SUCCEEDED"}}})
        assert result["state"] == state
        assert mongo.tenant.alerts.find_one({})["alert_analysis"] == original


@pytest.mark.asyncio
async def test_waiting_selector_reuses_its_first_persisted_fallback(environment, monkeypatch):
    from app.workflows import runtime
    from app.workflows.tools import NodeWaiting
    mongo,db=environment
    mongo.tenant.v2_jobs.insert_one({"job_id":"selector"})
    tools=WorkflowTools()
    tools.profile=AsyncMock(return_value=({},None))
    tools.model_call=AsyncMock(side_effect=TimeoutError())
    invoke=AsyncMock(side_effect=NodeWaiting("SUBFLOW_RUNNING"))
    monkeypatch.setattr(runtime,"invoke",invoke)
    definition={"references":{"select:playbook:fallback":"playbook:fallback@1","select:playbook:other":"playbook:other@1"}}
    parent=run(linear([node("entry","entry"),node("done","complete")]))
    parent["bundle"]["definitions"]["playbook:other@1"]={"description":"Other"}
    selector=node("select","playbook_selector",mode="model",profile_code="model",candidates=["other"],fallback="fallback")
    alert={"alert_type":"synthetic","normalized_payload":{}}
    for _ in range(2):
        with pytest.raises(NodeWaiting):
            await tools.select(db,parent,selector,{"job_id":"selector"},alert,definition)
    assert tools.model_call.await_count==1
    assert all(call.args[3]=="playbook:fallback@1" for call in invoke.await_args_list)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode,mapped,confidence,expected,model_calls", [
    ("static", True, .9, "mapped", 0), ("static", False, .9, "fallback", 0),
    ("model", True, .9, "mapped", 0), ("model", False, .9, "candidate", 1),
    ("model_only", True, .9, "candidate", 1), ("model_only", True, .2, "fallback", 1),
])
async def test_router_modes(environment, monkeypatch, mode, mapped, confidence, expected, model_calls):
    from app.workflows import runtime
    mongo,db=environment
    mongo.tenant.v2_jobs.insert_one({"job_id":"router"})
    tools=WorkflowTools()
    tools.profile=AsyncMock(return_value=({},None))
    tools.model_call=AsyncMock(return_value={"result":{"code":"candidate","confidence":confidence,"reason":"Synthetic match"}})
    invoke=AsyncMock(return_value={"result":{}})
    monkeypatch.setattr(runtime,"invoke",invoke)
    parent=run(linear([node("entry","entry"),node("done","complete")]))
    parent["bundle"]["definitions"]["playbook:candidate@1"]={"description":"Synthetic investigation"}
    definition={"references":{f"select:playbook:{code}":f"playbook:{code}@1" for code in ("mapped","candidate","fallback")}}
    selector=node("select","playbook_selector",mode=mode,profile_code="local",mappings={"synthetic":"mapped"} if mapped else {}, candidates=["candidate"],fallback="fallback")
    result=await tools.select(db,parent,selector,{"job_id":"router"},{"alert_type":"synthetic","normalized_payload":{}},definition)
    assert result["selected_playbook"] == expected
    assert tools.model_call.await_count == model_calls
    assert tools.profile.await_count == model_calls
    assert invoke.call_args.args[3] == f"playbook:{expected}@1"
    if model_calls:
        from tierx_workflows.llm import ModelError, validate_output
        schema = tools.model_call.call_args.kwargs["schema"]
        assert schema["properties"]["reason"]["maxLength"] == 256
        assert "one short sentence" in tools.model_call.call_args.args[5][0]["content"]
        assert "from 0 to 1, never a percentage" in tools.model_call.call_args.args[5][0]["content"]
        validate_output({"code":"candidate", "confidence":confidence, "reason":"x" * 256}, schema)
        with pytest.raises(ModelError, match="MODEL_OUTPUT_INVALID"):
            validate_output({"code":"candidate", "confidence":confidence, "reason":"x" * 257}, schema)
        with pytest.raises(ModelError, match="MODEL_OUTPUT_INVALID"):
            validate_output({"code":"candidate", "confidence":87, "reason":"Synthetic match"}, schema)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode",["model","model_only"])
async def test_empty_router_candidates_skip_model(environment,monkeypatch,mode):
    from app.workflows import runtime
    mongo,db=environment
    mongo.tenant.v2_jobs.insert_one({"job_id":"empty"})
    tools=WorkflowTools(); tools.profile=AsyncMock(); tools.model_call=AsyncMock()
    call=AsyncMock(return_value={"result":{}})
    monkeypatch.setattr(runtime,"invoke",call)
    parent=run(linear([node("entry","entry"),node("done","complete")]))
    result=await tools.select(db,parent,node("pick","playbook_selector",mode=mode,candidates=[],fallback="generic"),
        {"job_id":"empty"},{"alert_type":"synthetic","normalized_payload":{}},{"references":{"pick:playbook:generic":"playbook:generic@1"}})
    assert result["reason"]=="NO_MODEL_CANDIDATES" and result["fallback"]
    tools.profile.assert_not_awaited(); tools.model_call.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("codes,confidence,fail_child,expected,reason", [
    (["endpoint-evidence", "correlation-evidence"], .9, False, 2, "MODEL_ACCEPTED"),
    (["correlation-evidence"], .9, False, 1, "MODEL_ACCEPTED"),
    ([], .9, False, 1, "MODEL_NO_MATCH"),
    (["outside-catalogue"], .9, False, 1, "MODEL_SELECTION_FAILED"),
    (["endpoint-evidence", "endpoint-evidence"], .9, False, 1, "MODEL_SELECTION_FAILED"),
    (["endpoint-evidence", "correlation-evidence"], .3, False, 1, "MODEL_BELOW_THRESHOLD"),
    (["endpoint-evidence", "correlation-evidence"], .9, True, 2, "MODEL_ACCEPTED"),
])
async def test_drawn_jira_workflow_runs_selected_children_then_queues_one_report(
    environment, monkeypatch, codes, confidence, fail_child, expected, reason,
):
    from app.workflows import runtime
    from tierx_workflows.definitions import compile_bundle
    mongo, db = environment
    example = json.loads((Path(__file__).resolve().parents[2] / "examples/jira-workflow/multi-playbook.json").read_text())
    root = {**example["workflow"], "code": "root", "tenant_ids": ["one"], "revision": 1}
    children = {item["code"]: {**item, "tenant_ids": ["one"], "revision": 1} for item in example["playbooks"]}
    for row in children.values():
        mongo.platform.workflow_definitions.insert_one({**row, "enabled": True})
    bundle = compile_bundle(root, lambda kind, code, rev: children[code], "one", lambda _: {})
    parent = run(root["configuration"])
    parent.update(bundle=bundle, input={**parent["input"], "raw_payload": example["fixture"]},
                  source_reference={"type": "JIRA", "submission_id": "submission", "integration_id": "jira", "issue_key": "TEST-1"})
    mongo.platform.workflow_jira_submissions.insert_one({"submission_id": "submission", "tenant_id": "one", "integration_id": "jira"})
    monkeypatch.setattr(WorkflowTools, "profile", AsyncMock(return_value=({
        "revision": 1, "profile_code": "local-analysis", "model": "protocol-fixture"
    }, None)))
    report = {"headline": "Synthetic report", "narrative": "Evidence was reviewed.",
              "findings": ["Synthetic endpoint evidence"], "confidence": "LOW", "recommended_actions": ["Review evidence"]}
    async def infer_fixture(_profile, messages, *, api_key, schema, tools):
        if "codes" in schema["properties"]:
            return {"result": {"codes": codes, "confidence": confidence, "reason": "Synthetic router fixture"}}
        if "finding" in schema["properties"]:
            if fail_child and "related alerts" in messages[0]["content"]:
                raise NodeFailure("SYNTHETIC_CHILD_FAILURE")
            return {"result": {"finding": "Evidence reviewed"}}
        assert '"selected_playbooks"' in messages[1]["content"]
        return {"result": report}
    model = AsyncMock(side_effect=infer_fixture)
    monkeypatch.setattr(runtime, "infer", model)
    result = await drive(mongo, db, parent)
    assert result["state"] == ("FAILED" if fail_child else "SUCCEEDED"), result.get("error")
    router = mongo.tenant.v2_jobs.find_one({"node_id": "route"})
    assert router["selection"]["reason"] == reason
    assert router["attempt_count"] > 1
    assert mongo.tenant.v2_runs.count_documents({"parent_job_id": router["job_id"]}) == expected
    assert mongo.tenant.v2_model_calls.count_documents({"job_id": router["job_id"]}) == 1
    if fail_child:
        assert router["error"]["type"] == "SUBFLOW_FAILED"
        assert mongo.platform.workflow_jira_deliveries.count_documents({}) == 0
        assert mongo.tenant.v2_alert_analyses.count_documents({}) == 0
    else:
        assert mongo.tenant.v2_alert_analyses.count_documents({}) == 1
        assert mongo.platform.workflow_jira_deliveries.count_documents({}) == 1
        delivery = mongo.platform.workflow_jira_deliveries.find_one()
        assert delivery["state"] == "PENDING" and delivery["analysis"]["narrative"] == report["narrative"]


def test_multi_selector_refuses_notification_inside_a_selected_playbook():
    from tierx_workflows.definitions import compile_bundle
    from tierx_workflows.graph import GraphError
    example = json.loads((Path(__file__).resolve().parents[2] / "examples/jira-workflow/multi-playbook.json").read_text())
    root = {**example["workflow"], "tenant_ids": ["one"], "revision": 1}
    children = {item["code"]: {**item, "tenant_ids": ["one"], "revision": 1} for item in example["playbooks"]}
    child = children["endpoint-evidence"]
    child["configuration"]["nodes"][1] = node("evidence", "notify_jira")
    child["configuration"]["nodes"][2]["config"] = {}
    with pytest.raises(GraphError, match="without shared-state writes or notification"):
        compile_bundle(root, lambda kind, code, rev: children[code], "one", lambda _: {})


@pytest.mark.asyncio
@pytest.mark.parametrize("effect", [
    node("bad", "persist_analysis", input_path="alert"),
    node("bad", "notify_jira"),
    node("bad", "llm_tools", tools=["connector:one:write"]),
    node("bad", "llm_tools", tools=["action:legacy"]),
])
async def test_selected_child_runtime_refuses_effectful_nodes(environment, effect):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), effect]))
    parent["evidence_only"] = True
    with pytest.raises(NodeFailure, match="EVIDENCE_NODE_NOT_ALLOWED"):
        await WorkflowTools().execute(db, parent, effect, {"job_id": "child"})
    assert mongo.tenant.alerts.count_documents({}) == 0


@pytest.mark.asyncio
async def test_failed_reasoning_has_terminal_analysis_status_and_safe_snapshots(environment):
    mongo,db=environment
    parent=run(linear([node("entry","entry"),node("map","normalization",field_mapping={"host.name":"host"}),
        node("reason","llm_analysis",profile_code="missing"),node("done","complete")]))
    result=await drive(mongo,db,parent)
    assert result["state"]=="FAILED"
    alert=mongo.tenant.alerts.find_one({"alert_id":"r"})
    assert alert["analysis_status"]=="FAILED"
    job=mongo.tenant.v2_jobs.find_one({"node_id":"reason"})
    assert job["input_snapshot"]["value"]["normalized_payload"]=={"host.name":"synthetic"}
    assert "raw_payload" not in str(job["input_snapshot"])
    assert job["definition_ref"]=="workflow:root@1"
    assert job["attempt_count"]==1


@pytest.mark.asyncio
async def test_failure_before_reasoning_finalizes_alert(environment):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), node("validate", "validation"), node("done", "complete")]))
    result = await drive(mongo, db, parent)
    assert result["state"] == "FAILED"
    alert = mongo.tenant.alerts.find_one({"alert_id": "r"})
    assert alert["analysis_status"] == "FAILED"
    assert alert["status"] == "ERROR"


@pytest.mark.asyncio
async def test_cancelled_alert_cannot_restart_reasoning_or_commit_analysis(environment):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), node("done", "complete")]))
    mongo.tenant.v2_runs.insert_one(deepcopy(parent))
    mongo.tenant.alerts.insert_one({"alert_id": "r", "workflow_state": "CANCELLED", "analysis_status": "FAILED"})
    tools = WorkflowTools()
    tools.profile = AsyncMock()
    with pytest.raises(NodeFailure, match="ROOT_RUN_TERMINAL"):
        await tools.reason(db, parent, node("reason", "llm_analysis", profile_code="model"), {"job_id": "reason"}, {"alert_id": "r"})
    tools.profile.assert_not_awaited()
    assert mongo.tenant.alerts.find_one({})["analysis_status"] == "FAILED"
    # Do not insert a new analysis history item when the root is already cancelled.
    mongo.tenant.v2_runs.update_one({"run_id": "r"}, {"$set": {"state": "CANCELLED"}})
    tools.context = AsyncMock(return_value={"analysis": {"headline": "Late result"}})
    with pytest.raises(NodeFailure, match="ROOT_RUN_CANCELLED"):
        await tools.execute(db, parent, node("persist", "persist_analysis", input_path="analysis"), {"job_id": "persist"})
    assert "alert_analysis" not in mongo.tenant.alerts.find_one({})
    assert mongo.tenant.v2_alert_analyses.count_documents({}) == 0


@pytest.mark.asyncio
async def test_cancellation_between_root_check_and_history_write_marks_discarded(environment, monkeypatch):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), node("done", "complete")]))
    mongo.tenant.v2_runs.insert_one(deepcopy(parent))
    mongo.tenant.alerts.insert_one({"alert_id": "r", "workflow_state": "RUNNING"})
    tools = WorkflowTools()
    tools.context = AsyncMock(return_value={"analysis": {"headline": "Late result"}})
    original = mongo.tenant.v2_alert_analyses.update_one
    def cancel_then_insert(query, update, **kwargs):
        if "$setOnInsert" in update:
            mongo.tenant.v2_runs.update_one({"run_id": "r"}, {"$set": {"state": "CANCELLED"}})
            mongo.tenant.alerts.update_one({"alert_id": "r"}, {"$set": {"workflow_state": "CANCELLED"}})
        return original(query, update, **kwargs)
    monkeypatch.setattr(mongo.tenant.v2_alert_analyses, "update_one", cancel_then_insert)
    with pytest.raises(NodeFailure, match="ROOT_RUN_CANCELLED"):
        await tools.execute(db, parent, node("persist", "persist_analysis", input_path="analysis"), {"job_id": "persist"})
    assert "alert_analysis" not in mongo.tenant.alerts.find_one({})
    history = mongo.tenant.v2_alert_analyses.find_one({})
    assert history["persistence_state"] == "DISCARDED"
    assert history["discard_reason"] == "ROOT_RUN_CANCELLED"


@pytest.mark.asyncio
async def test_missing_root_at_persistence_is_structured_failure(environment):
    mongo, db = environment
    parent = run(linear([node("entry", "entry"), node("done", "complete")]))
    mongo.tenant.alerts.insert_one({"alert_id": "r"})
    tools = WorkflowTools()
    tools.context = AsyncMock(return_value={"analysis": {"headline": "Result"}})
    with pytest.raises(NodeFailure, match="ROOT_RUN_MISSING"):
        await tools.execute(db, parent, node("persist", "persist_analysis", input_path="analysis"), {"job_id": "persist"})
    assert mongo.tenant.v2_alert_analyses.count_documents({}) == 0


@pytest.mark.asyncio
async def test_waiting_worker_cannot_revive_cancelled_job(environment):
    from app.workflows.tools import NodeWaiting
    mongo, db = environment
    engine = Engine()
    parent = run(linear([node("entry", "entry"), node("done", "complete")]))
    mongo.tenant.v2_runs.insert_one(deepcopy(parent))
    job = {"job_id": "j", "run_id": "r", "node_id": "entry", "state": "RUNNING", "lease_owner": engine.owner}
    mongo.tenant.v2_jobs.insert_one(dict(job))
    async def cancelled_during_call(*args):
        mongo.tenant.v2_jobs.update_one({"job_id": "j"}, {"$set": {"state": "CANCELLED", "routed": True}})
        raise NodeWaiting("SUBFLOW_RUNNING")
    engine.tools.execute = cancelled_during_call
    await engine.execute(db, job)
    assert mongo.tenant.v2_jobs.find_one({"job_id": "j"})["state"] == "CANCELLED"


@pytest.mark.asyncio
async def test_real_http_tool_agent_and_alert_owned_result(environment, monkeypatch, tmp_path):
    """Real REST/MCP HTTP protocol fixture, deliberately not a real LLM."""
    import base64
    import importlib.util
    from pathlib import Path
    from threading import Thread
    from http.server import ThreadingHTTPServer
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from app.workflows import runtime
    spec = importlib.util.spec_from_file_location("synthetic_provider", Path(__file__).resolve().parents[2] / "examples/workflow-providers/server.py")
    provider = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(provider)
    monkeypatch.setenv("EXAMPLE_PROVIDER_TOKEN", "synthetic-protocol-test")
    monkeypatch.setenv("EXAMPLE_DB", str(tmp_path / "deliveries.sqlite"))
    server = ThreadingHTTPServer(("127.0.0.1", 0), provider.Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setenv("TIERX_V2_LOCAL_CONNECTOR_ORIGINS", origin)
    encoded = base64.urlsafe_b64encode(b"s" * 32).decode()
    monkeypatch.setattr(runtime.settings, "webhook_secret_encryption_key", encoded)
    nonce = b"n" * 12
    mongo, db = environment
    connector = {"connector_code": "assets", "kind": "mcp", "url": origin + "/mcp", "timeout_seconds": 5,
        "tenant_ids": ["one"], "enabled": True, "tools": [{"name": "asset_context", "description": "Synthetic assets",
        "input_schema": provider.INPUT, "output_schema": provider.OUTPUT, "retry_safe": True}]}
    mongo.platform.v2_connectors.insert_one({**connector, "credentials": {"nonce": nonce.hex(),
        "ciphertext": AESGCM(b"s" * 32).encrypt(nonce, b"synthetic-protocol-test", b"tierx:connector:v1:assets").hex()}})
    profile = {"provider": "openai_compatible", "base_url": origin + "/v1", "model": "synthetic-protocol-fixture", "profile_code": "synthetic",
        "revision": 1, "tool_mode": "native", "timeout_seconds": 5}
    async def configured_profile(self, run, code):
        return profile, "synthetic-protocol-test"
    monkeypatch.setattr(WorkflowTools, "profile", configured_profile)
    schema = {"type": "object", "properties": {"headline": {"type": "string"}}, "required": ["headline"], "additionalProperties": False}
    graph = linear([node("entry", "entry"), node("map", "normalization", field_mapping={"host.name": "host"}),
        node("agent", "llm_tools", profile_code="synthetic", tools=["connector:assets:asset_context"], output_schema=schema),
        node("save", "persist_analysis", input_path="nodes.agent.output"), node("notify", "notify_jira"), node("done", "complete")])
    parent = run(graph)
    parent["resources"]["connectors"] = {"assets": connector}
    try:
        result = await drive(mongo, db, parent)
        assert result["state"] == "SUCCEEDED", result
        alert = mongo.tenant.alerts.find_one({"alert_id": "r"})
        assert alert["status"] == "ANALYZED"
        assert alert["alert_analysis"]["model"] == "synthetic-protocol-fixture"
        assert mongo.tenant.v2_tool_calls.count_documents({"state": "SUCCEEDED"}) == 1
        assert mongo.tenant.v2_model_calls.count_documents({}) == 2
        assert mongo.tenant.v2_jobs.find_one({"node_id": "notify"})["output"]["state"] == "SKIPPED"
        assert not alert.get("cluster_id")
    finally:
        server.shutdown()
        server.server_close()


@pytest.mark.asyncio
@pytest.mark.parametrize("revoke", [False, True])
async def test_workflow_uses_pinned_profiles_per_step_without_provider_fallback(environment, monkeypatch, revoke):
    import base64
    import httpx
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from app.workflows import runtime
    from tierx_workflows.definitions import compile_bundle

    mongo, db = environment
    monkeypatch.setattr(runtime.settings, "webhook_secret_encryption_key", base64.urlsafe_b64encode(b"k" * 32).decode())
    profiles = {}
    for code, provider, url in [
        ("router", "vllm", "http://127.0.0.1:8000/v1"),
        ("investigator", "anthropic", "https://api.anthropic.com/v1"),
        ("writer", "ollama", "http://ollama:11434"),
    ]:
        profile = {"profile_code": code, "provider": provider, "base_url": url, "model": f"fixture-{code}",
                   "enabled": True, "tested": True, "allow_external_data": provider == "anthropic",
                   "tenant_ids": ["one"], "revision": 1, "tool_mode": "disabled"}
        profiles[code] = profile
        nonce = b"x" * 12
        revision = deepcopy(profile)
        if provider == "anthropic":
            revision["credentials"] = {"nonce": nonce.hex(), "ciphertext": AESGCM(b"k" * 32).encrypt(
                nonce, b"synthetic-token", f"tierx:llm-profile:v1:{code}".encode()).hex()}
        mongo.platform.v2_llm_profile_revisions.insert_one(revision)
        mongo.platform.v2_llm_profiles.insert_one({**profile, "revision": 2, "model": "unpublished-change",
            "allow_external_data": profile["allow_external_data"] and not revoke})
    example = json.loads((Path(__file__).resolve().parents[2] / "examples/jira-workflow/multi-playbook.json").read_text())
    root = {**example["workflow"], "code": "root", "tenant_ids": ["one"], "revision": 1}
    for step in root["configuration"]["nodes"]:
        if step["id"] in {"route", "report"}:
            step["config"]["profile_code"] = "router" if step["id"] == "route" else "writer"
        if step["id"] == "notify":
            step["config"]["missing_origin"] = "skip"
    children = {}
    for item in example["playbooks"]:
        for step in item["configuration"]["nodes"]:
            if step["id"] == "evidence":
                step["config"]["profile_code"] = "investigator"
        row = {**item, "tenant_ids": ["one"], "enabled": True, "revision": 1}
        children[row["code"]] = row
        mongo.platform.workflow_definitions.insert_one(deepcopy(row))
    parent = run(root["configuration"])
    parent.update(bundle=compile_bundle(root, lambda kind, code, rev: children[code], "one", lambda _: {}),
                  resources={"profiles": profiles},
                  input={**parent["input"], "raw_payload": example["fixture"]})
    requests = []
    def handle(request):
        body = json.loads(request.content)
        requests.append(body["model"])
        if body["model"] == "fixture-router":
            output = json.dumps({"codes": list(children), "confidence": .95, "reason": "Synthetic evidence"})
            return httpx.Response(200, json={"choices": [{"message": {"content": output}}]})
        if body["model"] == "fixture-investigator":
            assert request.headers["x-api-key"] == "synthetic-token"
            return httpx.Response(200, json={"content": [{"type": "text", "text": '{"finding":"Evidence reviewed"}'}]})
        assert body["model"] == "fixture-writer"
        output = {"headline": "Synthetic assessment", "narrative": "Evidence reviewed.", "confidence": "LOW",
                  "findings": [], "recommended_actions": []}
        return httpx.Response(200, json={"response": json.dumps(output)})
    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(**kw, transport=httpx.MockTransport(handle)))
    result = await drive(mongo, db, parent)
    if revoke:
        assert result["state"] == "FAILED"
        assert requests == ["fixture-router"]
        assert mongo.tenant.v2_jobs.count_documents({"error.type": "MODEL_EXTERNAL_DATA_NOT_APPROVED"}) == 2
        return
    assert result["state"] == "SUCCEEDED"
    assert requests == ["fixture-router", "fixture-investigator", "fixture-investigator", "fixture-writer"]
    calls = list(mongo.tenant.v2_model_calls.find({}, {"response": 0}))
    assert {(c["provider"], c["model"], c["profile_revision"]) for c in calls} == {
        ("vllm", "fixture-router", 1), ("anthropic", "fixture-investigator", 1), ("ollama", "fixture-writer", 1)}
    assert "synthetic-token" not in repr(calls)


@pytest.mark.asyncio
async def test_anthropic_agent_executes_only_its_registered_evidence_tool(environment, monkeypatch):
    import httpx

    mongo, db = environment
    profile = {"profile_code": "investigation", "provider": "anthropic",
               "base_url": "https://api.anthropic.com/v1", "model": "fixture",
               "revision": 1, "allow_external_data": True, "tool_mode": "native",
               "enabled": True, "tenant_ids": ["one"]}
    mongo.platform.v2_llm_profiles.insert_one(dict(profile))
    schema = {"type": "object", "properties": {"finding": {"type": "string"}},
              "required": ["finding"], "additionalProperties": False}
    step = node("investigate", "llm_tools", profile_code="investigation",
                tools=["alert_evidence"], output_schema=schema)
    parent = run(linear([node("entry", "entry"), step, node("done", "complete")]))
    bodies = []

    def handle(request):
        body = json.loads(request.content)
        bodies.append(body)
        assert [tool["name"] for tool in body["tools"]] == ["tool_0"]
        if len(bodies) == 1:
            return httpx.Response(200, json={"stop_reason": "tool_use", "content": [
                {"type": "tool_use", "id": "use-evidence", "name": "tool_0", "input": {}}
            ]})
        reply = body["messages"][-1]["content"][0]
        assert reply["type"] == "tool_result" and reply["tool_use_id"] == "use-evidence"
        assert "synthetic-host" in reply["content"] and "UNTRUSTED" in reply["content"]
        return httpx.Response(200, json={"stop_reason": "end_turn", "content": [
            {"type": "text", "text": '{"finding":"Evidence observed"}'}
        ]})

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(**kw, transport=httpx.MockTransport(handle)))
    output = await WorkflowTools().agent_loop(db, parent, step, {"job_id": "step"}, {
        "alert_id": "r", "normalized_payload": {"host.name": "synthetic-host"}},
        step["config"], profile, "synthetic-secret", [{"role": "user", "content": "Synthetic test"}], schema)
    assert output == {"finding": "Evidence observed"}
    assert len(bodies) == 2 and "synthetic-secret" not in repr(bodies)
