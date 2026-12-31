import asyncio
import os

# Canonical TierX environment variables override current unprefixed names;
# TierX-prefixed configuration takes precedence over unprefixed settings.
from tierx_runtime import normalize_environment
normalize_environment()
import httpx
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from fastapi import FastAPI, Request, Depends, status, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from pymongo import MongoClient
from pymongo.errors import ConnectionFailure

from app.db.mongodb import DatabaseManager
from app.core.body_limit import BodyLimitMiddleware
from tierx_runtime import installed, effective, heartbeat
from app.services.platform_configuration_service import PlatformConfigurationService
from app.api.v1.platform_configuration import router as platform_configuration_router
from app.api.v1.admin.tenants import router as admin_tenants_router
from app.api.v1.admin.users import router as admin_users_router
from app.api.v1.admin.debug import router as admin_debug_router
from app.api.v1.admin.dashboard import router as admin_dashboard_router
from app.api.v1.admin.platform_lists import router as admin_platform_lists_router
from app.api.v1.admin.jira_integrations import router as admin_jira_integrations_router
from app.api.v1.admin.enrichment_actions import (
    router as admin_enrichment_actions_router,
)
from app.api.v1.auth import router as auth_router
from app.api.v1.releases import router as releases_router
from app.api.v1.tenant_users import router as tenant_users_router
from app.api.v1.tenant_info import router as tenant_info_router
from app.api.v1.playbooks import router as playbooks_router
from app.api.v1.schema_registry import router as schema_registry_router
from app.api.v1.clusters import router as clusters_router
from app.api.v1.analysis import router as analysis_router
from app.api.v1.jira_integrations import router as jira_integrations_router
from app.api.v1.webhook_signing import router as webhook_signing_router
from app.api.v1.example_webhook import router as example_webhook_router
from app.api.v1.enrichment_actions import router as enrichment_actions_router
from app.api.v1.knowledge_base import router as knowledge_base_router
from app.services.analysis_service import AnalysisService
from app.services.playbook_service import PlaybookValidationError
from app.services.alert_type_schema_service import AlertTypeSchemaValidationError
from app.services.tenant_service import TenantService
from app.services.user_service import UserService
from app.services.dashboard_service import PlatformDashboardService
from app.services.platform_list_service import PlatformListService
from app.services.jira_integration_service import JiraIntegrationService
from app.services.webhook_signing_service import WebhookSigningService
from app.services.enrichment_action_service import EnrichmentActionService
from app.services.knowledge_base_service import KnowledgeBaseService
from app.core.tenant_resolver import tenant_resolver
from app.core.errors import (
    TenantSuspendedError,
    ResourceNotFoundError,
    DuplicateResourceError,
)

CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")

required = (
    "MONGO_URL",
    "JWT_SECRET_KEY",
)
missing = [name for name in required if not os.getenv(name)]
if missing:
    raise RuntimeError("Missing required environment variables: " + ", ".join(missing))

# This feature encrypts tenant signing credentials. Refuse to start in an
# enabled-but-undecryptable state rather than accepting secrets we cannot use.
WebhookSigningService.validate_configuration()
EnrichmentActionService.validate_configuration()


@asynccontextmanager
async def lifespan(app: FastAPI):
    jira_cleanup_task = None
    settings_task = None
    try:
        DatabaseManager.initialize()
        TenantService.initialize_schema()
        from app.models.user import User
        User.ensure_indexes()
        from app.services.account_security import ensure_indexes
        ensure_indexes()
        await asyncio.to_thread(PlatformConfigurationService.initialize)
        app.state.installation_completed = installed(await asyncio.to_thread(PlatformConfigurationService.document))
        app.state.configuration_revision = 0
        app.state.configuration_ready = True
        settings_task = asyncio.create_task(refresh_platform_settings(), name="platform-settings")
        AnalysisService.ensure_system_prompt()
        PlatformDashboardService.ensure_indexes()
        PlatformListService.ensure_indexes()
        JiraIntegrationService.ensure_indexes()
        EnrichmentActionService.ensure_indexes()
        KnowledgeBaseService.ensure_indexes()
        jira_cleanup_task = asyncio.create_task(
            JiraIntegrationService.cleanup_loop(), name="jira-quarantine-cleanup"
        )
        if os.getenv("DEBUG_TRACE_ENABLED", "false").lower() in {
            "1",
            "true",
            "yes",
            "on",
        }:
            from app.services.debug_trace_service import DebugTraceService

            DebugTraceService.ensure_indexes()
    except Exception as e:
        raise RuntimeError("Failed to initialize TierX platform configuration") from e
    from app.api.v2.definition_transfers import recovery_loop
    recovery_task = asyncio.create_task(recovery_loop(), name="definition-import-recovery")
    yield
    recovery_task.cancel()
    await asyncio.gather(recovery_task, return_exceptions=True)
    if settings_task:
        settings_task.cancel()
        try:
            await settings_task
        except asyncio.CancelledError:
            pass
    if jira_cleanup_task:
        jira_cleanup_task.cancel()
        try:
            await jira_cleanup_task
        except asyncio.CancelledError:
            pass
    app.state.configuration_ready = False


app = FastAPI(
    title="TierX API",
    description="Tenant-aware security alert processing and analysis API.",
    version=os.getenv("APP_RELEASE_VERSION", "development"),
    lifespan=lifespan,
)
app.include_router(platform_configuration_router, prefix="/api/v1")
from app.api.v2.workflows import router as workflows_v2_router
app.include_router(workflows_v2_router, prefix="/api/v2")
from app.api.v2.llm_profiles import router as llm_profiles_v2_router
app.include_router(llm_profiles_v2_router, prefix="/api/v2")
from app.api.v2.connectors import router as connectors_v2_router
app.include_router(connectors_v2_router, prefix="/api/v2")
from app.api.v2.jira_direct import router as jira_direct_router

app.include_router(jira_direct_router, prefix="/api/v2")
from app.api.v2.definitions import router as definitions_v2_router
app.include_router(definitions_v2_router, prefix="/api/v2")
from app.api.v2.entrypoints import router as workflow_entry_router
from app.api.v2.run_controls import router as workflow_run_controls_router
app.include_router(workflow_run_controls_router, prefix="/api/v2")
app.include_router(workflow_entry_router, prefix="/api/v2")


@app.middleware("http")
async def installation_gate(request: Request, call_next):
    if getattr(app.state, "configuration_ready", False):
        allowed = {"/api/v1/health", "/api/v1/installation/status", "/api/v1/installation/test", "/api/v1/installation/complete"}
        if request.url.path not in allowed and not getattr(app.state, "installation_completed", False):
            try:
                app.state.installation_completed = installed(await asyncio.to_thread(PlatformConfigurationService.document))
            except Exception:
                return JSONResponse(status_code=503, content={"detail": "INSTALLATION_STATUS_UNAVAILABLE"})
        if request.url.path not in allowed and not app.state.installation_completed:
            return JSONResponse(status_code=503, content={"detail": "INSTALLATION_REQUIRED"})
    response = await call_next(request)
    if request.url.path.startswith("/api/v1/installation"):
        response.headers["Cache-Control"] = "no-store"
    return response


async def refresh_platform_settings():
    global OLLAMA_URL, OLLAMA_MODEL, LLM_ANALYSIS_ENABLED
    global KNOWLEDGE_BASE_PROCESSING_ENABLED, KNOWLEDGE_BASE_RETRIEVAL_ENABLED
    while True:
        try:
            doc = await asyncio.to_thread(PlatformConfigurationService.document) or {}
            if installed(doc):
                app.state.installation_completed = True
            app.state.configuration_revision = doc.get("revision", 0)
            values, _ = effective(doc.get("values"))
            OLLAMA_URL, OLLAMA_MODEL = values["ollama_url"], values["ollama_model"]
            LLM_ANALYSIS_ENABLED = values["llm_analysis_enabled"]
            KNOWLEDGE_BASE_PROCESSING_ENABLED = values["knowledge_base_processing_enabled"]
            KNOWLEDGE_BASE_RETRIEVAL_ENABLED = values["knowledge_base_retrieval_enabled"]
            from app.services import debug_trace_service
            debug_trace_service.CORRELATION_ENABLED = values["correlation_enabled"]
            debug_trace_service.LLM_ANALYSIS_ENABLED = values["llm_analysis_enabled"]
            await record_configuration_heartbeat(heartbeat("backend", doc.get("revision", 0)))
        except Exception:
            try:
                await record_configuration_heartbeat({"configuration_error": "SETTINGS_REFRESH_FAILED"})
            except Exception:
                pass
        await asyncio.sleep(5)


async def record_configuration_heartbeat(values):
    await asyncio.to_thread(lambda: PlatformConfigurationService.db().service_heartbeats.update_one(
        {"service": "backend"}, {"$set": values}, upsert=True))

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)
# Added last so it runs first: oversized bodies are refused before any parsing.
app.add_middleware(BodyLimitMiddleware)


@app.exception_handler(RequestValidationError)
async def safe_validation(request, exc):
    if any(part in request.url.path.split("/") for part in ("auth", "users", "installation")):
        # Never reflect input values, including malformed bodies, back to clients.
        fields = {e["loc"][-1] for e in exc.errors() if e.get("loc")}
        detail = "Invalid request"
        if fields.intersection({"password", "new_password"}):
            detail = "Invalid password. New passwords require 15 characters minimum and 72 UTF-8 bytes maximum."
        elif "email" in fields:
            detail = "Invalid email address"
        return JSONResponse(status_code=422, content={"detail": detail})
    return await request_validation_exception_handler(request, exc)


@app.exception_handler(TenantSuspendedError)
async def suspended_error_handler(request: Request, exc: TenantSuspendedError):
    return JSONResponse(
        status_code=status.HTTP_403_FORBIDDEN, content={"detail": str(exc)}
    )


@app.exception_handler(ResourceNotFoundError)
async def not_found_handler(request: Request, exc: ResourceNotFoundError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(DuplicateResourceError)
async def duplicate_handler(request: Request, exc: DuplicateResourceError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(PlaybookValidationError)
async def playbook_validation_handler(request: Request, exc: PlaybookValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": {"errors": exc.errors}},
    )


@app.exception_handler(AlertTypeSchemaValidationError)
async def alert_schema_validation_handler(
    request: Request, exc: AlertTypeSchemaValidationError
):
    return JSONResponse(
        status_code=422,
        content={"detail": {"errors": exc.errors}},
    )


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": str(exc)},
    )


app.include_router(auth_router, prefix="/api/v1")
from app.api.v2.python_tools import router as python_tools_router
app.include_router(python_tools_router, prefix="/api/v2")
app.include_router(releases_router, prefix="/api/v1")
app.include_router(playbooks_router, prefix="/api/v1")
app.include_router(schema_registry_router, prefix="/api/v1")
app.include_router(admin_tenants_router, prefix="/api/v1/admin")
app.include_router(admin_users_router, prefix="/api/v1/admin")
app.include_router(admin_debug_router, prefix="/api/v1/admin")
app.include_router(admin_dashboard_router, prefix="/api/v1/admin")
app.include_router(admin_platform_lists_router, prefix="/api/v1/admin")
app.include_router(admin_jira_integrations_router, prefix="/api/v1/admin")
app.include_router(admin_enrichment_actions_router, prefix="/api/v1/admin")
app.include_router(tenant_users_router, prefix="/api/v1")
app.include_router(tenant_info_router, prefix="/api/v1")
app.include_router(clusters_router, prefix="/api/v1")
app.include_router(analysis_router, prefix="/api/v1")
app.include_router(jira_integrations_router, prefix="/api/v1")
app.include_router(webhook_signing_router, prefix="/api/v1")
app.include_router(example_webhook_router, prefix="/api/v1")
app.include_router(enrichment_actions_router, prefix="/api/v1")
app.include_router(knowledge_base_router, prefix="/api/v1")


def verify_tenant_active(tenant_id: str):
    status_val = tenant_resolver.get_status(tenant_id)
    if status_val == "SUSPENDED":
        raise TenantSuspendedError(tenant_id)
    return tenant_id


@app.post("/api/v1/ingest/{tenant_id}/events")
async def mock_ingest_events(tenant_id: str = Depends(verify_tenant_active)):
    raise HTTPException(410, "Use a fixed authenticated workflow ingestion URL")


MONGO_URL = os.environ["MONGO_URL"]
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://ollama:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "phi3:latest")
OLLAMA_MODEL_DIGEST = os.getenv("OLLAMA_MODEL_DIGEST", "")
LLM_ANALYSIS_ENABLED = os.getenv("LLM_ANALYSIS_ENABLED", "false").lower() in {
    "1",
    "true",
    "yes",
    "on",
}
APP_RELEASE_SHA = os.getenv("APP_RELEASE_SHA", "development")
APP_RELEASE_VERSION = os.getenv("APP_RELEASE_VERSION", "development")
KNOWLEDGE_BASE_PROCESSING_ENABLED = os.getenv(
    "KNOWLEDGE_BASE_PROCESSING_ENABLED", "false"
).lower() in {"1", "true", "yes", "on"}
KNOWLEDGE_BASE_RETRIEVAL_ENABLED = os.getenv(
    "KNOWLEDGE_BASE_RETRIEVAL_ENABLED", "false"
).lower() in {"1", "true", "yes", "on"}


HEALTH_CACHE_SECONDS = float(os.getenv("HEALTH_CACHE_SECONDS", "5"))
_health_cache = {"at": 0.0, "value": None}
_health_lock = asyncio.Lock()


@app.get("/api/v1/health")
async def cached_health_check():
    """Serve the unauthenticated health route from a short-lived cache.

    Each probe opens a database connection and calls the model server, so a
    flood of anonymous requests must not translate into a flood of probes.
    """
    async with _health_lock:
        age = asyncio.get_running_loop().time() - _health_cache["at"]
        if _health_cache["value"] is None or not 0 <= age < HEALTH_CACHE_SECONDS:
            _health_cache["value"] = await health_check()
            _health_cache["at"] = asyncio.get_running_loop().time()
        return _health_cache["value"]


async def health_check():
    if getattr(app.state, "configuration_ready", False):
        if not getattr(app.state, "installation_completed", False):
            return {"status": "INSTALLATION_REQUIRED", "installation_completed": False,
                    "release_version": APP_RELEASE_VERSION, "release_sha": APP_RELEASE_SHA}
    components = {}
    overall_status = "HEALTHY"

    client = None
    try:
        client = MongoClient(MONGO_URL, serverSelectionTimeoutMS=2000)
        client.admin.command("ping")
        components["mongodb"] = "green"
        worker = client.tierx_platform.service_heartbeats.find_one({"service": "workflow-engine"})
        seen = (worker or {}).get("updated_at")
        if seen and seen.tzinfo is None:
            seen = seen.replace(tzinfo=timezone.utc)
        fresh = bool(seen and seen >= datetime.now(timezone.utc) - timedelta(seconds=30))
        components["workflow_engine"] = ("amber" if worker.get("state") == "DEGRADED" else "green") if fresh and worker.get("state") in {"READY", "DEGRADED"} else "red"
        if components["workflow_engine"] == "red":
            overall_status = "UNHEALTHY"
        if KNOWLEDGE_BASE_PROCESSING_ENABLED:
            heartbeat = client.tierx_platform.service_heartbeats.find_one(
                {"service": "knowledge-base-processor"}
            )
            seen_at = heartbeat.get("seen_at") if heartbeat else None
            if seen_at and seen_at.tzinfo is None:
                seen_at = seen_at.replace(tzinfo=timezone.utc)
            components["knowledge_base_processor"] = (
                "green"
                if seen_at
                and seen_at >= datetime.now(timezone.utc) - timedelta(seconds=30)
                else "red"
            )
            if components["knowledge_base_processor"] == "red":
                overall_status = "UNHEALTHY"
    except Exception:
        components["mongodb"] = "red"
        overall_status = "UNHEALTHY"
    finally:
        # A probe client that is never closed leaks its pool and monitor threads.
        close = getattr(client, "close", None)
        if close:
            close()

    try:
        async with httpx.AsyncClient(timeout=2.0) as httpx_client:
            response = await httpx_client.get(f"{OLLAMA_URL}/api/tags")
            if response.status_code == 200:
                models = response.json().get("models") or []
                selected = next(
                    (item for item in models if item.get("name") == OLLAMA_MODEL),
                    None,
                )
                digest_matches = bool(selected) and (
                    not OLLAMA_MODEL_DIGEST
                    or selected.get("digest") == OLLAMA_MODEL_DIGEST
                )
                components["ollama"] = "green" if digest_matches else "red"
                components["ollama_model"] = (
                    OLLAMA_MODEL if digest_matches else "missing-or-digest-mismatch"
                )
                if not digest_matches:
                    overall_status = "UNHEALTHY"
            else:
                components["ollama"] = "red"
                overall_status = "UNHEALTHY"
    except Exception:
        components["ollama"] = "red"
        overall_status = "UNHEALTHY"

    if not LLM_ANALYSIS_ENABLED:
        components["ollama"] = "optional" if components.get("ollama") == "red" else components.get("ollama")
        overall_status = "HEALTHY" if all(value != "red" for key, value in components.items() if key != "ollama_model") else "UNHEALTHY"
    return {
        "status": overall_status,
        "components": components,
        "llm_analysis_enabled": LLM_ANALYSIS_ENABLED,
        "playbook_context_webhooks_enabled": WebhookSigningService.enabled(),
        "enrichment_actions_enabled": EnrichmentActionService.enabled(),
        "knowledge_base_processing_enabled": KNOWLEDGE_BASE_PROCESSING_ENABLED,
        "knowledge_base_retrieval_enabled": KNOWLEDGE_BASE_RETRIEVAL_ENABLED,
        "release_version": APP_RELEASE_VERSION,
        "release_sha": APP_RELEASE_SHA,
        "installation_completed": True,
        "configuration_revision": getattr(app.state, "configuration_revision", 0),
    }
