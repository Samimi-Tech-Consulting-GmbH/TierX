"""Regression tests for the security audit fixes."""
import asyncio

import pytest
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from app.core import body_limit
from app.core.body_limit import BodyLimitMiddleware
from app.core.security import validate_deployment_secrets

STRONG = "k" * 32
SAMPLE_JWT = "local-only-jwt-signing-key-change-me-32chars"


@pytest.mark.parametrize("environment", ["development", "test", "Development"])
def test_local_environments_accept_sample_secrets(environment):
    validate_deployment_secrets({"PYTHON_ENV": environment, "JWT_SECRET_KEY": SAMPLE_JWT})


@pytest.mark.parametrize("environ,named", [
    ({"JWT_SECRET_KEY": SAMPLE_JWT}, "JWT_SECRET_KEY"),
    ({"JWT_SECRET_KEY": "short"}, "at least 32 bytes"),
    ({"JWT_SECRET_KEY": STRONG, "PLATFORM_ADMIN_PASSWORD": "local-admin-password-change-me"},
     "PLATFORM_ADMIN_PASSWORD"),
    ({"JWT_SECRET_KEY": STRONG,
      "MONGO_URL": "mongodb://root:local-mongodb-password-change-me@mongodb:27017/"},
     "MONGO_URL"),
])
@pytest.mark.parametrize("environment", ["production", "staging", "", None])
def test_deployments_refuse_sample_or_short_secrets(environment, environ, named):
    env = dict(environ)
    if environment is not None:
        env["PYTHON_ENV"] = environment
    with pytest.raises(RuntimeError) as error:
        validate_deployment_secrets(env)
    assert named in str(error.value)
    # The refused value itself must never reach logs.
    assert "local-" not in str(error.value) and "short" not in str(error.value)


def test_deployment_with_unique_secrets_starts():
    validate_deployment_secrets({
        "PYTHON_ENV": "production", "JWT_SECRET_KEY": STRONG,
        "PLATFORM_ADMIN_PASSWORD": "a unique administrator passphrase",
        "MONGO_URL": "mongodb://root:unique@mongodb:27017/",
    })


def limited_client(monkeypatch, default=64, public=16):
    monkeypatch.setattr(body_limit, "DEFAULT_LIMIT", default)
    monkeypatch.setattr(body_limit, "PUBLIC_LIMIT", public)
    seen = []

    async def echo(request):
        seen.append(len(await request.body()))
        return JSONResponse({"size": seen[-1]})

    paths = ["/api/v1/tenants/t/playbooks", "/api/v2/workflows/w/tenants/t/ingest",
             "/api/v1/auth/login"]
    app = Starlette(routes=[Route(path, echo, methods=["POST"]) for path in paths])
    app.add_middleware(BodyLimitMiddleware)
    return TestClient(app), seen


def test_declared_oversized_body_is_refused_before_the_route_runs(monkeypatch):
    client, seen = limited_client(monkeypatch)
    assert client.post("/api/v1/tenants/t/playbooks", content=b"x" * 64).status_code == 200
    response = client.post("/api/v1/tenants/t/playbooks", content=b"x" * 65)
    assert response.status_code == 413
    assert response.json() == {"detail": "Request body too large"}
    assert seen == [64]


@pytest.mark.parametrize("path", ["/api/v2/workflows/w/tenants/t/ingest", "/api/v1/auth/login"])
def test_unauthenticated_routes_use_the_smaller_limit(monkeypatch, path):
    client, seen = limited_client(monkeypatch)
    assert client.post(path, content=b"x" * 16).status_code == 200
    assert client.post(path, content=b"x" * 17).status_code == 413
    assert seen == [16]


def test_streamed_body_without_length_is_cut_off(monkeypatch):
    client, seen = limited_client(monkeypatch)

    def chunks():
        for _ in range(10):
            yield b"x" * 10

    response = client.post("/api/v1/tenants/t/playbooks", content=chunks())
    assert response.status_code == 413
    assert seen == []


def test_ingest_route_is_covered_by_the_public_limit():
    from main import app
    assert any(type(m.cls) is type and m.cls is BodyLimitMiddleware for m in app.user_middleware)
    assert body_limit.limit_for("/api/v2/workflows/code/tenants/tenant/ingest") == body_limit.PUBLIC_LIMIT
    assert body_limit.limit_for("/api/v1/examples/playbook-context-webhook") == body_limit.PUBLIC_LIMIT
    assert body_limit.limit_for("/api/v1/tenants/t/knowledge-base/documents") == body_limit.DEFAULT_LIMIT


def test_health_probe_is_cached_and_its_client_closed(monkeypatch):
    import main
    probes, closed = [], []

    class Mongo:
        def __init__(self, *args, **kwargs):
            probes.append(1)
        @property
        def admin(self):
            raise RuntimeError("database unavailable")
        def close(self):
            closed.append(1)

    class Ollama:
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def get(self, *args): raise RuntimeError("unavailable")

    monkeypatch.setattr(main, "MongoClient", Mongo)
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: Ollama())
    monkeypatch.setattr(main.app.state, "configuration_ready", False, raising=False)
    monkeypatch.setattr(main, "_health_cache", {"at": 0.0, "value": None})

    async def flood():
        return await asyncio.gather(*(main.cached_health_check() for _ in range(50)))

    results = asyncio.run(flood())
    assert all(result["status"] == "UNHEALTHY" for result in results)
    assert len(probes) == 1 and len(closed) == 1
