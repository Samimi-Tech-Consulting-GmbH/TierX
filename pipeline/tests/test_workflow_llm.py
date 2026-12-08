import json
from unittest.mock import AsyncMock

import httpx
import mongomock
import pytest
from tierx_workflows import GraphError, decide, default_graph, validate_graph
from tierx_workflows.llm import ModelError, anthropic_schema, infer, private_vllm_endpoint
from tierx_workflows.safety import sanitize
from app.workflows.tools import NodeFailure, Tools
from workflow_database import Database

READY = {
    "type": "object",
    "properties": {"ready": {"type": "boolean"}},
    "required": ["ready"],
    "additionalProperties": False,
}


@pytest.mark.asyncio
@pytest.mark.parametrize("provider,url", [
    ("vllm", "http://127.0.0.1:8000/v1"),
    ("openai", "https://api.openai.com/v1"),
    ("anthropic", "https://api.anthropic.com/v1"),
])
async def test_named_provider_tool_round_trip(monkeypatch, provider, url):
    seen = []

    def handle(request):
        body = json.loads(request.content)
        seen.append((request, body))
        assert b"synthetic-key" not in request.content
        if provider == "anthropic":
            assert request.url.path == "/v1/messages"
            assert request.headers["x-api-key"] == "synthetic-key"
            assert "authorization" not in request.headers
            assert body["system"] == "System instructions"
            assert body["tools"][0]["input_schema"]["type"] == "object"
            if len(seen) == 1:
                return httpx.Response(200, json={"stop_reason": "tool_use", "content": [
                    {"type": "tool_use", "id": "echo-1", "name": "echo", "input": {}}
                ]})
            assert body["messages"][-2]["content"][0]["type"] == "tool_use"
            assert body["messages"][-1] == {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": "echo-1", "content": "Observed"}
            ]}
            assert body["output_config"]["format"]["schema"] == READY
            return httpx.Response(200, json={"content": [{"type": "text", "text": '{"ready":true}'}]})
        assert request.url.path == "/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer synthetic-key"
        if provider == "openai":
            assert body["max_completion_tokens"] == 256 and body["store"] is False
            assert "max_tokens" not in body and "temperature" not in body
        else:
            assert body["max_tokens"] == 256
        if len(seen) == 1:
            return httpx.Response(200, json={"choices": [{"message": {
                "role": "assistant", "content": None, "tool_calls": [
                    {"id": "echo-1", "type": "function", "function": {"name": "echo", "arguments": "{}"}}
                ]
            }}]})
        assert body["messages"][-1]["tool_call_id"] == "echo-1"
        assert body["response_format"]["json_schema"]["schema"] == READY
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"ready":true}'}}]})

    cls = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: cls(**kw, transport=httpx.MockTransport(handle)))
    profile = {"provider": provider, "base_url": url, "model": "fixture",
               "allow_external_data": url.startswith("https:"), "max_tokens": 256}
    tools = [{"type": "function", "function": {"name": "echo", "parameters": {"type": "object"}}}]
    messages = [{"role": "system", "content": "System instructions"}, {"role": "user", "content": "Synthetic alert"}]
    outcome = await infer(profile, messages, api_key="synthetic-key", tools=tools)
    assert outcome["calls"] == [{"name": "echo", "arguments": {}, "id": "echo-1"}]
    final = await infer(profile, [*messages, outcome["message"], {"role": "tool", "content": "Observed",
                       "tool_call_id": "echo-1"}], api_key="synthetic-key", tools=tools, schema=READY)
    assert final["result"] == {"ready": True}


@pytest.mark.asyncio
@pytest.mark.parametrize("provider,url,body,expected", [
    ("openai", "https://api.openai.com/v1", {"choices": [{"message": {"refusal": "private text"}}]}, "MODEL_REFUSED"),
    ("anthropic", "https://api.anthropic.com/v1", {"stop_reason": "max_tokens"}, "MODEL_OUTPUT_TRUNCATED"),
    ("anthropic", "https://api.anthropic.com/v1", {"content": [{"type": "text", "text": "{}"}]}, "MODEL_OUTPUT_INVALID"),
])
async def test_named_provider_safe_error(monkeypatch, provider, url, body, expected):
    cls = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: cls(**kw, transport=httpx.MockTransport(
        lambda _: httpx.Response(200, json=body))))
    with pytest.raises(ModelError, match=f"^{expected}$"):
        await infer({"provider": provider, "base_url": url, "model": "fixture", "allow_external_data": True},
                    [], api_key="synthetic-key", schema=READY)


def test_anthropic_schema_projection_preserves_field_names():
    schema = {"type": "object", "properties": {"maxLength": {"type": "string", "maxLength": 10}}}
    assert anthropic_schema(schema)["properties"] == {"maxLength": {"type": "string"}}
    assert schema["properties"]["maxLength"]["maxLength"] == 10


def test_vllm_local_connect_never_uses_a_nonprivate_address(monkeypatch):
    from urllib.parse import urlsplit

    endpoint = urlsplit("http://inference.internal:8000/v1")
    monkeypatch.setattr("socket.getaddrinfo", lambda *_, **__: [(None, None, None, "", ("10.0.0.10", 8000))])
    assert private_vllm_endpoint(endpoint) == "http://10.0.0.10:8000/v1"
    monkeypatch.setattr("socket.getaddrinfo", lambda *_, **__: [(None, None, None, "", ("169.254.1.1", 8000))])
    with pytest.raises(ModelError, match="MODEL_ENDPOINT_NOT_PRIVATE"):
        private_vllm_endpoint(endpoint)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "provider,native",
    [
        ("ollama", False),
        ("ollama", True),
        ("openai_compatible", False),
        ("openai_compatible", True),
    ],
)
async def test_explicit_provider_protocols_and_key_not_in_body(
    monkeypatch, provider, native
):
    captured = []

    def handle(request):
        captured.append(request)
        call = {
            "id": "call-one",
            "function": {
                "name": "tool_0",
                "arguments": {} if provider == "ollama" else "{}",
            },
        }
        message = (
            {"role": "assistant", "tool_calls": [call]}
            if native
            else {"role": "assistant", "content": '{"ready":true}'}
        )
        body = (
            {"message": message}
            if provider == "ollama" and native
            else (
                {"response": '{"ready":true}'}
                if provider == "ollama"
                else {"choices": [{"message": message}]}
            )
        )
        return httpx.Response(200, json=body)

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: original(**kwargs, transport=httpx.MockTransport(handle)),
    )
    profile = {
        "provider": provider,
        "base_url": "https://inference.example",
        "model": "test-model",
    }
    result = await infer(
        profile,
        [{"role": "user", "content": "Synthetic evidence"}],
        api_key="synthetic-test-key",
        schema=None if native else READY,
        tools=[{"type": "function"}] if native else None,
    )
    assert result["kind"] == ("tool_calls" if native else "final")
    assert b"synthetic-test-key" not in captured[0].content
    assert captured[0].headers["authorization"] == "Bearer synthetic-test-key"
    if provider == "ollama":
        assert captured[0].url.path == ("/api/chat" if native else "/api/generate")
        payload = json.loads(captured[0].content)
        assert payload["options"]["num_ctx"] == 2048
        assert payload["options"]["num_batch"] == 32


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status,content",
    [
        (500, {"error": "private-provider-detail"}),
        (200, {"response": "not JSON"}),
        (200, {"response": '{"unexpected":true}'}),
    ],
)
async def test_invalid_model_output_fails_closed(monkeypatch, status, content):
    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: original(
            **kwargs,
            transport=httpx.MockTransport(
                lambda _: httpx.Response(status, json=content)
            )
        ),
    )
    with pytest.raises(ModelError) as exc:
        await infer(
            {"provider": "ollama", "base_url": "http://ollama", "model": "test"},
            [],
            schema=READY,
        )
    assert "private-provider-detail" not in str(exc.value)


@pytest.mark.asyncio
async def test_emulated_calls_are_persisted_and_replayed_without_model_or_tool_repetition(
    monkeypatch,
):
    db = Database(mongomock.MongoClient(tz_aware=True).tenant)
    tools = Tools()
    mock = AsyncMock(
        side_effect=[
            {
                "result": {
                    "kind": "tool_calls",
                    "calls": [{"name": "tool_0", "arguments": {}}],
                }
            },
            {"result": {"kind": "final", "result": {"ready": True}}},
        ]
    )
    monkeypatch.setattr("app.workflows.tools.infer", mock)
    arguments = (
        db,
        {},
        {"job_id": "node-call"},
        {
            "alert_id": "a",
            "normalized_payload": {
                "host.hostname": "example",
                "api_key": "must-not-leave",
            },
            "raw_payload": {"private": "raw-must-not-leave"},
        },
        {"tools": ["alert_evidence"], "max_rounds": 5, "max_calls": 10},
        {"tool_mode": "json_emulated"},
        None,
        [],
        READY,
    )
    first = await tools.tool_loop(*arguments)
    second = await tools.tool_loop(*arguments)
    assert first == second and mock.await_count == 2
    assert db.raw.v2_tool_calls.count_documents({}) == 1
    assert "must-not-leave" not in str(list(db.raw.v2_tool_calls.find({})))
    assert "raw-must-not-leave" not in str(mock.call_args_list)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "call",
    [
        {"name": "shell", "arguments": {}},
        {"name": "tool_0", "arguments": {"url": "https://unapproved.example"}},
    ],
)
async def test_unapproved_calls_cannot_execute(monkeypatch, call):
    db = Database(mongomock.MongoClient().tenant)
    monkeypatch.setattr(
        "app.workflows.tools.infer",
        AsyncMock(return_value={"result": {"kind": "tool_calls", "calls": [call]}}),
    )
    with pytest.raises(NodeFailure, match="UNAUTHORIZED_TOOL_ARGUMENTS"):
        await Tools().tool_loop(
            db,
            {},
            {"job_id": "call"},
            {},
            {"tools": ["alert_evidence"]},
            {"tool_mode": "json_emulated"},
            None,
            [],
            READY,
        )
    assert db.raw.v2_tool_calls.count_documents({}) == 0


def test_flat_ecs_cidr_and_known_credential_redaction():
    assert decide(
        {"alert": {"normalized_payload": {"source.ip": "10.20.30.40"}}},
        {
            "path": "alert.normalized_payload.source.ip",
            "operator": "cidr_contains",
            "value": "10.0.0.0/8",
        },
    )
    assert not decide(
        {"values": [1]}, {"path": "values", "operator": "contains", "value": True}
    )
    value = sanitize(
        {
            "api_key": "secret",
            "credentials": {"password": "secret"},
            "url": "https://example.com/?access_token=secret",
        }
    )
    assert "secret" not in json.dumps(value)


def test_resource_query_injection_and_remote_schema_refs_rejected():
    graph = default_graph()
    graph["nodes"][7]["config"]["profile_code"] = {"$ne": None}
    with pytest.raises(GraphError):
        validate_graph(graph)
    graph = default_graph()
    graph["nodes"][7]["config"]["output_schema"] = {
        "$ref": "https://unapproved.example/schema"
    }
    with pytest.raises(GraphError):
        validate_graph(graph)
