"""Platform-owned reusable definitions; runtime resources remain tenant-local."""
import base64
import binascii
import hashlib
import secrets
from copy import deepcopy
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from tierx_workflows.definitions import compile_bundle, validate_definition
from tierx_workflows.graph import GraphError, NODE_TYPES, checksum, validate_graph_shape

from app.api.dependencies.auth import require_platform_admin
from app.api.v2.definition_transfers import router as transfers_router
from app.api.v2.workflows import db_for, engine_enabled, resources
from app.db.mongodb import DatabaseManager

router = APIRouter(prefix="/admin/workflow-definitions", tags=["Workflow studio"],
                   dependencies=[Depends(require_platform_admin)])


def now():
    return datetime.now(timezone.utc)


def platform():
    db = DatabaseManager.get_tenant_database("tierx_platform")
    db.workflow_definitions.create_index([("kind", 1), ("code", 1)], unique=True)
    db.workflow_definition_revisions.create_index([("kind", 1), ("code", 1), ("revision", 1)], unique=True)
    db.workflow_entries.create_index([("code", 1), ("tenant_id", 1)], unique=True)
    return db


class Definition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=4096)
    tenant_ids: list[str] = Field(max_length=1000)
    enabled: bool = True
    configuration: dict
    expected_version: int = Field(default=0, ge=0)
    allow_incomplete: bool = Field(default=False, exclude=True)
    thumbnail: str | None = Field(default=None, max_length=180_000)

    @field_validator("thumbnail")
    @classmethod
    def validate_thumbnail(cls, value):
        if value is None:
            return None
        prefix = "data:image/png;base64,"
        if not value.startswith(prefix):
            raise ValueError("Thumbnail must be an inline PNG")
        try:
            data = base64.b64decode(value[len(prefix):], validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("Invalid thumbnail encoding") from exc
        # Restrict to the preview dimensions and cap the encoded payload above.
        if (len(data) < 45 or data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"
                or int.from_bytes(data[16:20], "big") != 640
                or int.from_bytes(data[20:24], "big") != 360
                or not data.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")):
            raise ValueError("Thumbnail must be a 640 × 360 PNG")
        return value


def published(kind, code, revision=None):
    db = platform()
    current = db.workflow_definitions.find_one({"kind": kind, "code": code, "enabled": True, "deleted_at": None})
    if not current:
        raise GraphError(f"Unavailable {kind} definition: {code}")
    row = db.workflow_definition_revisions.find_one(
        {"kind": kind, "code": code, "revision": revision or current.get("active_revision")}, {"_id": 0})
    if not row:
        raise GraphError(f"Publish referenced {kind} before use: {code}")
    # Revocation is immediate, but immutable graph/configuration revisions stay pinned.
    row["tenant_ids"], row["enabled"] = current["tenant_ids"], current["enabled"]
    return row


def with_publication_dates(db, rows):
    # A newer revision may exist without having won activation. Match the exact
    # active revision, including for definitions published before this field existed.
    active = [{"kind": r["kind"], "code": r["code"], "revision": r["active_revision"]}
              for r in rows if r.get("active_revision")]
    if not active:
        return rows
    dates = {}
    for rev in db.workflow_definition_revisions.find(
        {"$or": active}, {"kind": 1, "code": 1, "revision": 1, "published_at": 1}
    ):
        published_at = rev.get("published_at")
        if isinstance(published_at, datetime):
            # PyMongo returns naive UTC datetimes by default.
            dates[rev["kind"], rev["code"], rev["revision"]] = (
                published_at if published_at.tzinfo else published_at.replace(tzinfo=timezone.utc)
            )
    for row in rows:
        row["last_published_at"] = dates.get((row["kind"], row["code"], row.get("active_revision")))
    return rows


@router.get("")
def listing(kind: Literal["workflow", "playbook", "agent"] | None = None):
    from tierx_workflows.templates import templates
    query = {"deleted_at": None, **({"kind": kind} if kind else {})}
    db = platform()
    rows = list(db.workflow_definitions.find(query, {"_id": 0}).sort([("kind", 1), ("code", 1)]))
    return {"items": with_publication_dates(db, rows),
            "node_types": sorted(NODE_TYPES), "templates": templates()}


@router.get("/alert-executions/{alert_id}")
def alert_execution(alert_id: str):
    for tenant in platform().tenants.find({"deleted_at": None}, {"tenant_id": 1, "db_name": 1}):
        if not tenant.get("db_name"):
            continue
        row = DatabaseManager.get_tenant_database(tenant["db_name"]).v2_runs.find_one({"alert_id": alert_id,
            "parent_run_id": {"$exists": False}}, {"run_id": 1, "tenant_id": 1, "definition_ref": 1})
        if row:
            return {key: row[key] for key in ("run_id", "tenant_id", "definition_ref")}
    raise HTTPException(404, "No workflow execution recorded")


@router.put("/{kind}/{code}")
def save(kind: Literal["workflow", "playbook", "agent"], code: str, body: Definition,
         user=Depends(require_platform_admin)):
    from tierx_workflows.definitions import CODE
    if not CODE.fullmatch(code):
        raise HTTPException(422, "Invalid immutable definition code")
    if kind == "agent" and body.thumbnail is not None:
        raise HTTPException(422, "Only workflows and playbooks support thumbnails")
    issues = []
    try:
        if kind in {"workflow", "playbook"} and body.allow_incomplete:
            config = body.configuration
            validate_graph_shape(config, editor_draft=True)
            # Keep the exact canvas, even when execution validation would add defaults or fail.
            try:
                validate_definition(kind, config)
            except GraphError as exc:
                issues.append(str(exc))
            except (TypeError, ValueError, KeyError, AttributeError, IndexError, OverflowError):
                issues.append("Check the settings of unfinished steps.")
        else:
            config = validate_definition(kind, body.configuration)
        for tenant_id in set(body.tenant_ids):
            db_for(tenant_id)
    except (GraphError, TypeError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    db = platform()
    collection = db.workflow_definitions
    row = {**body.model_dump(exclude={"expected_version", "thumbnail"}), "configuration": config,
           "kind": kind, "code": code, "draft_version": body.expected_version + 1,
           "updated_at": now(), "updated_by": user.user_id}
    if kind != "agent":
        # Clear an older preview when saving without an image so it cannot misrepresent this draft.
        row["thumbnail"] = body.thumbnail
        row["draft_issues"] = issues
        row["unpublished_changes"] = True
    try:
        if body.expected_version == 0:
            collection.insert_one(deepcopy(row))
        else:
            changed = collection.update_one({"kind": kind, "code": code, "draft_version": body.expected_version,
                                             "deleted_at": None}, {"$set": row})
            if not changed.matched_count:
                raise HTTPException(409, "Definition changed; reload")
    except DuplicateKeyError as exc:
        raise HTTPException(409, "Definition already exists") from exc
    saved = collection.find_one({"kind": kind, "code": code}, {"_id": 0})
    return with_publication_dates(db, [saved])[0]


@router.get("/{kind}/{code}/revisions")
def revisions(kind: str, code: str):
    return {"items": list(platform().workflow_definition_revisions.find(
        {"kind": kind, "code": code}, {"_id": 0}).sort("revision", -1))}


@router.post("/{kind}/{code}/publish")
def publish(kind: str, code: str, user=Depends(require_platform_admin),
            expected_version: int | None = None):
    db = platform()
    draft = db.workflow_definitions.find_one({"kind": kind, "code": code, "deleted_at": None}, {"_id": 0})
    if not draft or not draft.get("enabled"):
        raise HTTPException(404, "Enabled definition not found")
    if expected_version is not None and draft["draft_version"] != expected_version:
        raise HTTPException(409, "Draft changed; reload and review before publishing")
    if draft.get("draft_issues"):
        raise HTTPException(422, draft["draft_issues"][0])
    if not isinstance(draft.get("tenant_ids"), list):
        raise HTTPException(422, "Invalid tenant access; save the draft again")
    if draft.get("import_id") and not draft["tenant_ids"]:
        raise HTTPException(422, "Select tenant access before publishing this import")
    pending = draft.get("provenance", {}).get("pending_pins", {})
    if pending:
        # Local revisions need not start at one (even failed publications consume numbers).
        nodes = {n.get("id"): n for n in draft.get("configuration", {}).get("nodes", []) if isinstance(n, dict)}
        for slot, code_to_pin in pending.items():
            node = nodes.get(slot, {})
            cfg = node.get("config") or {}
            if (node.get("type") not in {"agent", "playbook_call"} or not isinstance(cfg, dict)
                    or cfg.get("definition_code") != code_to_pin):
                raise HTTPException(422, f"Restore imported reference {slot} to {code_to_pin} before publishing")
            if not cfg.get("revision"):
                child = "agent" if node.get("type") == "agent" else "playbook"
                try:
                    cfg["revision"] = published(child, cfg["definition_code"])["revision"]
                except GraphError as exc:
                    raise HTTPException(422, str(exc)) from exc
    draft_version = draft["draft_version"]
    counter = f"{kind}:{code}"
    db.workflow_publication_sequences.update_one({"_id": counter},
        {"$setOnInsert": {"value": draft.get("active_revision", 0)}}, upsert=True)
    revision = db.workflow_publication_sequences.find_one_and_update({"_id": counter},
        {"$inc": {"value": 1}}, return_document=ReturnDocument.AFTER)["value"]
    row = {**draft, "revision": revision, "published_at": now(), "published_by": user.user_id}
    compiled = {}
    try:
        for tenant_id in draft["tenant_ids"]:
            tenant = db_for(tenant_id)
            bundle = compile_bundle(row, published, tenant_id, lambda graph: resources(tenant, graph, tenant_id))
            compiled[tenant_id] = bundle
    except (GraphError, TypeError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    # Immutable publication is idempotent; activation occurs only after every tenant validates.
    db.workflow_definition_revisions.update_one({"kind": kind, "code": code, "revision": revision},
                                               {"$setOnInsert": row}, upsert=True)
    for tenant_id, bundle in compiled.items():
        tenant = db_for(tenant_id)
        tenant.v2_revisions.update_one({"flow_id": f"{kind}:{code}", "revision": revision},
            {"$setOnInsert": {"flow_id": f"{kind}:{code}", "revision": revision,
                "definition_kind": kind, "definition_code": code, "tenant_id": tenant_id,
                "bundle": bundle, "graph": bundle["definitions"][bundle["root"]]["graph"],
                "resources": bundle["definitions"][bundle["root"]]["resources"],
                "published_at": now(), "checksum": checksum(bundle)}}, upsert=True)
    from tierx_workflows.triggers import entry

    cfg = entry(row["configuration"]) if kind == "workflow" else {}
    activation = {
        "active_revision": revision,
        "unpublished_changes": False,
        "schedule_enabled": cfg.get("trigger") == "schedule" and cfg.get("schedule_enabled", False),
    }
    if pending:
        activation.update({"configuration": draft["configuration"], "provenance.pending_pins": {},
                           "draft_version": draft_version + 1})
    changed = db.workflow_definitions.update_one({"kind": kind, "code": code, "draft_version": draft_version,
                                                  "enabled": True, "deleted_at": None,
                                                  "$or": [{"active_revision": {"$exists": False}}, {"active_revision": {"$lt": revision}}]},
                                                 {"$set": activation})
    if not changed.matched_count:
        raise HTTPException(409, "Draft changed during publication; publish the current draft")
    return {"kind": kind, "code": code, "revision": revision, "activated": True}


@router.delete("/{kind}/{code}", status_code=204)
def delete(kind: str, code: str, user=Depends(require_platform_admin)):
    platform().workflow_definitions.update_one({"kind": kind, "code": code, "deleted_at": None},
        {"$set": {"deleted_at": now(), "enabled": False, "updated_by": user.user_id}})


class EntryCredential(BaseModel):
    tenant_id: str
    jira_connection_ids: list[str] = Field(default_factory=list, max_length=100)


@router.post("/workflow/{code}/entry-credentials")
def entry_credentials(code: str, body: EntryCredential, user=Depends(require_platform_admin)):
    try:
        row = published("workflow", code)
    except GraphError as exc:
        raise HTTPException(422, str(exc)) from exc
    if body.tenant_id not in row["tenant_ids"]:
        raise HTTPException(403, "Workflow not assigned to tenant")
    db_for(body.tenant_id)
    for integration_id in set(body.jira_connection_ids):
        if not platform().jira_integrations.find_one({"integration_id": integration_id, "state": "ACTIVE"}):
            raise HTTPException(422, "Active Jira site connection required")
    token = secrets.token_urlsafe(32)
    platform().workflow_entries.update_one({"code": code, "tenant_id": body.tenant_id},
        {"$set": {"token_hash": hashlib.sha256(token.encode()).hexdigest(),
                  "jira_connection_ids": sorted(set(body.jira_connection_ids)), "enabled": True,
                  "updated_at": now(), "updated_by": user.user_id}}, upsert=True)
    return {"token": token, "path": f"/api/v2/workflows/{code}/tenants/{body.tenant_id}/ingest",
            "jira_path": f"/api/v2/workflows/{code}/tenants/{body.tenant_id}/jira/submissions"}


@router.delete("/workflow/{code}/entry-credentials/{tenant_id}", status_code=204)
def revoke_entry(code: str, tenant_id: str):
    platform().workflow_entries.update_one({"code": code, "tenant_id": tenant_id}, {"$set": {"enabled": False}})


router.include_router(transfers_router)
