import asyncio
import base64
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from tierx_workflows.definitions import compile_bundle, validate_definition
from tierx_workflows.graph import GraphError
from tierx_workflows.jira_direct import comment_request, encrypt
from tierx_workflows.run_context import ContextError, assign, merge, trigger_context

from app.workflows import jira_direct, runtime
from app.workflows.engine import Engine
from app.workflows.runtime import WorkflowTools
from app.workflows.tools import NodeFailure
from test_workflow_runtime import drive, environment, linear, node, run


CLOUD = "00000000-0000-0000-0000-000000000001"
ORIGIN = {"type": "JIRA", "cloud_id": CLOUD, "project_key": "LAB", "issue_id": "51",
          "issue_key": "LAB-1", "submission_id": "synthetic"}


def test_direct_comment_uses_verified_immutable_id_even_for_key_input():
    policy = {"cloud_id": CLOUD, "project_keys": ["LAB"], "enabled": True, "tenant_ids": ["one"]}
    url, _ = comment_request(policy, policy, ORIGIN, "one", "LAB-1", "Fixture")
    assert url.endswith("/issue/51/comment")
    with pytest.raises(ValueError, match="ISSUE_MISMATCH"):
        comment_request(policy, policy, {**ORIGIN, "issue_id": "invalid"}, "one", "LAB-1", "Fixture")


def test_missing_null_limits_and_no_partial_assignment():
    context = {"vars": {"present": None}, "nodes": {"input": {"value": {"raw_payload": {"private": True},
                                                                        "api_key": "do-not-export"}}}}
    previous = {"old": {"value": 1}}
    with pytest.raises(ContextError, match="SOURCE_MISSING"):
        assign(context, previous, {"first": {"value": 2}, "next": {"path": "vars.absent"}}, "setter", "job")
    assert previous == {"old": {"value": 1}}
    result = assign(context, previous, {"x": {"path": "vars.present"}, "y": {"path": "nodes.input.value"}}, "setter", "job")
    assert result["x"]["value"] is None
    assert result["y"]["value"] == {"api_key": "[REDACTED]"}
    for assignments in ({"large": {"value": "a" * 32768}}, {f"v{i}": {"value": 0} for i in range(65)}):
        with pytest.raises(ContextError, match="LIMIT_EXCEEDED"):
            assign(context, {}, assignments, "setter", "job")
    assert trigger_context({"input": {"source_reference": ORIGIN}}) == {}
    assert set(trigger_context({"source_reference": ORIGIN})["jira"]) == {"issue_id", "issue_key", "project_key"}


@pytest.mark.parametrize("assignments", [{}, {"a.b": {"value": 0}}, {"x": {"value": 1, "path": "alert.id"}},
                                         {"password": {"value": "placeholder"}}, {"x": {"path": ""}}])
def test_invalid_assignment_definitions(assignments):
    with pytest.raises(GraphError):
        validate_definition("workflow", linear([
            node("entry", "entry"), node("set", "set_variables", assignments=assignments), node("done", "complete"),
        ]))


@pytest.mark.asyncio
async def test_rest_variables_drive_decision_webhook_and_output(environment, monkeypatch):
    mongo, db = environment
    send = AsyncMock(return_value={})
    monkeypatch.setattr(WorkflowTools, "connector", send)
    graph = linear([
        node("entry", "entry"),
        node("initial", "set_variables", assignments={"tag": {"value": "first"}}),
        node("overwrite", "set_variables", assignments={"tag": {"value": "updated"}}),
        node("decide", "decision", path="vars.tag", operator="eq", value="updated"),
        node("web", "webhook", connector_code="fixture", tool_name="observe", data_paths={"tag": "vars.tag"}),
        node("done", "complete", output_path="vars.tag"),
    ])
    graph["edges"][3]["sourceHandle"] = "true"
    graph["edges"].append({"id": "no", "source": "decide", "sourceHandle": "false", "target": "failed"})
    graph["nodes"].append(node("failed", "dead_letter"))
    validate_definition("workflow", graph)
    result = await drive(mongo, db, run(graph))
    assert result["state"] == "SUCCEEDED" and result["output"] == "updated"
    assert send.await_args.args[5]["data"] == {"tag": "updated"}
    downstream = mongo.tenant.v2_jobs.find_one({"node_id": "web"})
    assert downstream["run_variables"]["tag"]["node_id"] == "overwrite"
    assert downstream["input_snapshot"]["value"]["upstream"]["overwrite"]["output"] == {"assigned": ["tag"]}
    # Routing retry uses the same durable downstream job ID and snapshot.
    await Engine().route(db, mongo.tenant.v2_jobs.find_one({"node_id": "overwrite"}))
    assert mongo.tenant.v2_jobs.count_documents({"node_id": "decide"}) == 1


@pytest.mark.parametrize("other,conflict", [("same", False), ("different", True)])
@pytest.mark.asyncio
async def test_parallel_context_merges_or_routes_error(environment, other, conflict):
    mongo, db = environment
    graph = {
        "format_version": "2.0", "input_capabilities": ["raw"],
        "nodes": [node("entry", "entry"), node("fork", "fork", join_id="join", branches=["left", "right"]),
                  node("left", "set_variables", assignments={"shared": {"value": "same"}, "x": {"value": 1}}),
                  node("right", "set_variables", assignments={"shared": {"value": other}, "y": {"value": 2}}),
                  node("join", "join", fork_id="fork"), node("done", "complete", output_path="vars"),
                  node("failed", "dead_letter")],
        "edges": [
            {"id": str(i), "source": source, "target": target, "sourceHandle": port}
            for i, (source, target, port) in enumerate([
                ("entry", "fork", "success"), ("fork", "left", "left"), ("fork", "right", "right"),
                ("left", "join", "success"), ("right", "join", "success"), ("join", "done", "success"),
                ("join", "failed", "error"),
            ])
        ],
    }
    validate_definition("workflow", graph)
    result = await drive(mongo, db, run(graph))
    join_job = mongo.tenant.v2_jobs.find_one({"node_id": "join"})
    if conflict:
        assert join_job["port"] == "error"
        assert join_job["error"]["type"] == "RUN_VARIABLE_CONFLICT"
    else:
        assert result["output"] == {"shared": "same", "x": 1, "y": 2}


def test_inherited_branch_is_not_a_competing_write():
    base = {"key": {"value": 1, "node_id": "base", "job_id": "a"}}
    branch = {"key": {"value": 2, "node_id": "branch", "job_id": "b"}}
    assert merge(base, [base, branch]) == branch


@pytest.mark.asyncio
async def test_child_inherits_but_parent_must_explicitly_return(environment):
    mongo, db = environment
    root = linear([node("entry", "entry"), node("normalize", "normalization", field_mapping={"host.name": "host"}),
                   node("parent", "set_variables", assignments={"a": {"value": "parent"}}),
                   node("call", "playbook_call", definition_code="investigate"),
                   node("return", "set_variables", assignments={"returned": {"path": "nodes.call.output.result"}}),
                   node("done", "complete", output_path="vars")])
    child = linear([node("entry", "entry"),
                    node("copy", "set_variables", assignments={"before": {"path": "vars.a"}, "a": {"value": "child"}}),
                    node("done", "complete", output_path="vars")], ["normalization"])
    bundle = compile_bundle(
        {"kind": "workflow", "code": "root", "name": "Root fixture", "revision": 1, "tenant_ids": ["one"], "configuration": root},
        lambda *_: {"kind": "playbook", "code": "investigate", "name": "Child fixture", "revision": 1, "tenant_ids": ["one"], "configuration": child},
        "one", lambda _: {},
    )
    result = await drive(mongo, db, {**run(root), "bundle": bundle})
    assert result["output"] == {"a": "parent", "returned": {"a": "child", "before": "parent"}}


@pytest.fixture
def jira(environment, monkeypatch):
    mongo, db = environment
    key = base64.urlsafe_b64encode(b"t" * 32).decode()
    monkeypatch.setattr(jira_direct.settings, "webhook_secret_encryption_key", key)
    connection = {"_id": "jira-synthetic", "code": "jira-synthetic", "cloud_id": CLOUD,
                  "project_keys": ["LAB"], "enabled": True, "tenant_ids": ["one"], "revision": 1}
    mongo.platform.workflow_jira_direct_connections.insert_one({**connection, "credentials": encrypt(connection, key, "synthetic-token")})
    example = json.loads((Path(__file__).resolve().parents[2] / "examples/jira-workflow/direct-comment.json").read_text())
    graph = validate_definition("workflow", example["configuration"])
    parent = run(graph)
    parent.update(source_reference=ORIGIN, resources={"jira_direct": {"jira-synthetic": connection}})
    return mongo, db, parent


@pytest.mark.asyncio
async def test_jira_workflow_posts_directly_once_with_durable_receipt(jira, monkeypatch):
    mongo, db, parent = jira
    async def analysis(self, *args):
        return {"result": {"comment": "Synthetic report\nConfirmed fixture"}}, "success"

    original = WorkflowTools.execute
    async def dispatch(self, db, run, node, job):
        if node["type"] == "llm_analysis":
            return await analysis(self, db, run, node, job)
        return await original(self, db, run, node, job)

    monkeypatch.setattr(WorkflowTools, "execute", dispatch)
    transport = AsyncMock(return_value=("DELIVERED", "123"))
    monkeypatch.setattr(jira_direct, "post_comment", transport)
    result = await drive(mongo, db, parent)
    assert result["state"] == "SUCCEEDED" and result["output"]["comment_id"] == "123"
    job = mongo.tenant.v2_jobs.find_one({"node_id": "comment"})
    assert job["run_variables"]["jira_issue_id"]["value"] == "51"
    assert (await original(WorkflowTools(), db, parent, parent["graph"]["nodes"][-2], job))[0]["comment_id"] == "123"
    assert transport.await_count == 1
    url, payload, _ = transport.await_args.args
    assert url == f"https://api.atlassian.com/ex/jira/{CLOUD}/rest/api/3/issue/51/comment"
    assert len(payload["body"]["content"]) == 2
    assert mongo.platform.workflow_jira_deliveries.count_documents({}) == 0
    receipt = mongo.tenant.v2_jira_comment_deliveries.find_one()
    assert "Synthetic report" not in str(receipt) and "synthetic-token" not in str(receipt)


@pytest.mark.asyncio
@pytest.mark.parametrize("change,error", [
    ("issue", "ISSUE_MISMATCH"), ("cloud", "ORIGIN_NOT_ALLOWED"), ("project", "ORIGIN_NOT_ALLOWED"),
    ("tenant", "CONNECTION_REVOKED"), ("disabled", "CONNECTION_REVOKED"), ("empty", "INVALID_COMMENT"),
    ("crash", "DELIVERY_UNCERTAIN"), ("timeout", "DELIVERY_UNCERTAIN"),
])
async def test_jira_policy_and_ambiguous_dispatch(jira, monkeypatch, change, error):
    mongo, db, parent = jira
    transport = AsyncMock(side_effect=asyncio.TimeoutError)
    monkeypatch.setattr(jira_direct, "post_comment", transport)
    issue, comment = "51", "Synthetic report"
    parent["source_reference"] = dict(ORIGIN)
    if change == "issue":
        issue = "52"
    if change == "cloud":
        parent["source_reference"]["cloud_id"] = "wrong"
    if change == "project":
        parent["source_reference"]["project_key"] = "OTHER"
    if change in {"tenant", "disabled"}:
        mongo.platform.workflow_jira_direct_connections.update_one({}, {"$set": (
            {"tenant_ids": ["other"]} if change == "tenant" else {"enabled": False})})
    if change == "empty":
        comment = " "
    if change == "crash":
        mongo.tenant.v2_jira_comment_deliveries.insert_one({"_id": "job", "state": "DISPATCHING"})
    for _ in range(2):
        with pytest.raises(NodeFailure, match=error):
            await jira_direct.deliver(db, runtime.get_database(), parent, {"job_id": "job"}, "jira-synthetic", issue, comment)
    assert transport.await_count == (1 if change == "timeout" else 0)


@pytest.mark.asyncio
@pytest.mark.parametrize("status,payload,expected", [
    (201, {"id": "7"}, ("DELIVERED", "7")),
    (201, {}, ("UNCERTAIN", "JIRA_DIRECT_DELIVERY_UNCERTAIN")),
    (403, {"error": "must not leak"}, ("REJECTED", "JIRA_DIRECT_HTTP_403")),
    (500, {}, ("UNCERTAIN", "JIRA_DIRECT_DELIVERY_UNCERTAIN")),
    (302, {}, ("UNCERTAIN", "JIRA_DIRECT_DELIVERY_UNCERTAIN")),
])
async def test_post_transport_contract(monkeypatch, status, payload, expected):
    def handle(request):
        assert request.method == "POST"
        assert request.headers["authorization"] == "Bearer fixture"
        assert request.url.host == "api.atlassian.com"
        return httpx.Response(status, json=payload, headers={"Location": "https://example.invalid/"})

    client = httpx.AsyncClient
    monkeypatch.setattr(jira_direct.httpx, "AsyncClient", lambda **kwargs: client(
        transport=httpx.MockTransport(handle), **kwargs))
    assert await jira_direct.post_comment(f"https://api.atlassian.com/ex/jira/{CLOUD}", {}, "fixture") == expected
