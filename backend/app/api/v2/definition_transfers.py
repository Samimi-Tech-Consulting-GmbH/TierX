"""Platform-only package operations. Imported definitions have no active revisions."""

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from app.api.dependencies.auth import require_platform_admin
from app.services.definition_packages import (
    executable,
    identity,
    pack,
    resource_slots,
    rewrite,
    validate_package,
)
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import DuplicateKeyError
from tierx_runtime import env_value
from tierx_workflows.definitions import CODE, references
from tierx_workflows.graph import GraphError, checksum

router = APIRouter()
platform_admin = Depends(require_platform_admin)
Kind = Literal["workflow", "playbook"]
log = logging.getLogger(__name__)


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int | None = Field(default=None, gt=0, lt=2**63)
    draft_version: int | None = Field(default=None, gt=0, lt=2**63)


class Source(Version):
    tenant_id: str | None = None


class Copy(Version):
    code: str
    name: str = Field(min_length=1, max_length=128)
    tenant_ids: list[str] = Field(default_factory=list, max_length=1000)


class Transfer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    package: Annotated[str, Field(max_length=24 * 1024 * 1024)] | dict
    code: str | None = None
    name: str | None = Field(default=None, min_length=1, max_length=128)
    tenant_ids: list[str] = Field(default_factory=list, max_length=1000)
    mappings: dict[str, str] = Field(default_factory=dict)


class Commit(Transfer):
    token: str = Field(pattern=r"^[a-f0-9]{64}$")


def lookup(db, kind, code, rev=None):
    if not CODE.fullmatch(code):
        raise GraphError("Invalid definition code")
    if rev:
        return db.workflow_definition_revisions.find_one({"kind": kind, "code": code, "revision": rev})
    return db.workflow_definitions.find_one({"kind": kind, "code": code, "deleted_at": None})


def source_row(db, kind, code, source):
    try:
        row = lookup(db, kind, code, source.revision)
    except GraphError as exc:
        raise HTTPException(422, str(exc)) from exc
    if not row:
        raise HTTPException(404, "Definition not found")
    if source.draft_version and source.draft_version != row["draft_version"]:
        raise HTTPException(409, "Draft changed. Reload first.")
    return row


def pinned(db, row, tenant_id):
    from app.api.v2 import definitions as studio

    tenants = row["tenant_ids"]
    if tenant_id is not None and tenant_id not in tenants:
        raise GraphError("Select an authorized source tenant")
    if not tenants and not references(row["kind"], row["configuration"]):
        # A leaf needs only the immutable definition, even for an ungranted publication.
        return None
    snapshot = None
    bundle_digest = None
    for tenant in [tenant_id] if tenant_id else tenants:
        record = studio.db_for(tenant).v2_revisions.find_one(
            {"flow_id": row["kind"] + ":" + row["code"], "revision": row["revision"]}
        )
        if not record or not record.get("bundle"):
            raise GraphError("Missing publication snapshot; select another source tenant")
        links = {k: v["references"] for k, v in record["bundle"]["definitions"].items()}
        digest = checksum(record["bundle"])
        if snapshot is not None and bundle_digest != digest:
            raise GraphError("Different publication snapshots. Select a source tenant.")
        snapshot = links
        bundle_digest = digest
    if snapshot is None:
        raise GraphError("No tenant snapshot exists for this version. Export the saved draft instead.")

    def resolve(parent, slot, kind, code, rev):
        ref = snapshot.get(parent, {}).get(slot)
        child = ref and lookup(db, kind, code, int(ref.split("@")[-1]))
        if not child or identity(child) != ref:
            raise GraphError("Missing pinned dependency")
        return child

    return resolve


@router.post("/{kind}/{code}/export")
def export_package(kind: Kind, code: str, body: Source, user=platform_admin):
    from app.api.v2 import definitions as studio

    db = studio.platform()
    row = source_row(db, kind, code, body)
    try:
        resolve = (
            pinned(db, row, body.tenant_id)
            if body.revision
            else (lambda parent, slot, kind, code, rev: studio.published(kind, code, rev))
        )
        result = pack(row, env_value("app_release_version") or "development", resolve)
    except GraphError as exc:
        raise HTTPException(422, str(exc)) from exc
    log.info("Definition export user=%s root=%s hash=%s", user.user_id, result["root"], result["checksum"])
    return Response(
        json.dumps(result, indent=2, ensure_ascii=False),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{code}.tierx.json"'},
    )


@router.post("/{kind}/{code}/duplicate")
def duplicate(kind: Kind, code: str, body: Copy, user=platform_admin):
    from app.api.v2 import definitions as studio

    row = source_row(studio.platform(), kind, code, body)
    result = studio.save(
        kind,
        body.code,
        studio.Definition(
            name=body.name,
            description=row.get("description", ""),
            tenant_ids=body.tenant_ids,
            configuration=row["configuration"],
        ),
        user,
    )
    log.info("Definition duplicate user=%s source=%s target=%s", user.user_id, identity(row), body.code)
    return result


def options(db, tenants, rows):
    """Offer only approved resources. Never send provider/connector documents to the browser."""
    choices = {"kb": ["kb:tenant"], "schema": [], "connector": [], "python": [], "profile": [], "jira": []}
    allowed = {"enabled": True}
    if tenants:
        allowed["tenant_ids"] = {"$all": list(tenants)}
    for item in db.v2_connectors.find(allowed, {"connector_code": 1, "tools.name": 1}):
        for tool in item["tools"]:
            choices["connector"].append(f"connector:{item['connector_code']}:{tool['name']}")
    for key, collection, field, extra in [
        ("profile", db.v2_llm_profiles, "profile_code", {"tested": True}),
        ("python", db.workflow_python_tools, "code", {"active_revision": {"$gt": 0}}),
        ("jira", db.workflow_jira_direct_connections, "_id", {}),
    ]:
        choices[key] = [key + ":" + item[field] for item in collection.find({**allowed, **extra}, {field: 1})]
    if tenants:
        choices["schema"] = [
            "schema:" + code
            for code in set.intersection(
                *(
                    set(t.alert_type_schemas.distinct("schema_id", {"deleted_at": None}))
                    for t in tenants.values()
                )
            )
        ]
    uses = {}
    for key, row in rows.items():
        for node, _, ref in resource_slots(row):
            uses.setdefault(ref, []).append((key, node))
    result = {}
    schema_versions = {}
    for ref, nodes in uses.items():
        kind = ref.split(":")[0]
        candidates = set(choices[kind])
        if kind == "schema":
            for _, node in nodes:
                version = node["config"].get("schema_version")
                if version:
                    if version not in schema_versions:
                        approved = set(choices["schema"])
                        for tenant in tenants.values():
                            approved &= {
                                "schema:" + c
                                for c in tenant.alert_type_schemas.distinct(
                                    "schema_id", {"version": version, "deleted_at": None}
                                )
                            }
                        schema_versions[version] = approved
                    candidates &= schema_versions[version]
        if kind == "profile" and any(n["type"] == "llm_tools" for _, n in nodes):
            candidates -= {
                "profile:" + p for p in db.v2_llm_profiles.distinct("profile_code", {"tool_mode": "disabled"})
            }
        if kind == "connector":
            candidates = {c for c in candidates if c.split(":", 2)[2] == ref.split(":", 2)[2]}
        result[ref] = {"choices": sorted(candidates), "nodes": [k + "/" + n["id"] for k, n in nodes]}
    return result


def available(code, taken):
    candidate = code
    i = 1
    while candidate in taken:
        suffix = "-imported" + (f"-{i}" if i > 1 else "")
        candidate = code[: 64 - len(suffix)] + suffix
        i += 1
    return candidate


def matching_children(db, current, local, tenants, row, targets):
    """Compare the complete resolved graph, including transitive floating calls."""
    if not row["references"] or not current.get("active_revision"):
        return True
    expected = set()

    def collect(child):
        if not child["revision"]:
            return False
        key = identity(child)
        if key in expected:
            return True
        expected.add(key)
        return all(collect(targets[k]) for k in child["children"])

    if not all(collect(targets[k]) for k in row["references"].values()):
        return False
    from app.api.v2 import definitions as studio

    for tid in tenants or local["tenant_ids"]:
        tenant = tenants.get(tid)
        if tenant is None:
            tenant = studio.db_for(tid)
        snapshot = tenant.v2_revisions.find_one(
            {"flow_id": local["kind"] + ":" + local["code"], "revision": local["revision"]}
        )
        if not snapshot or not snapshot.get("bundle"):
            return False
        bundle = snapshot["bundle"]
        if bundle.get("root") not in bundle.get("definitions", {}):
            return False
        children = set(bundle["definitions"]) - {bundle["root"]}
        if len(children) != len(expected):
            return False
        for ref in children - expected:
            prior = bundle["definitions"].get(ref)
            if not prior or not all(k in prior for k in ("kind", "code", "revision")):
                return False
            old = lookup(db, prior["kind"], prior["code"], prior["revision"])
            if not old or not any(
                t["kind"] == prior["kind"]
                and t["code"] == prior["code"]
                and t["revision"]
                and identity(t) in expected
                and executable(prior["kind"], old["configuration"]) == t["digest"]
                for t in targets.values()
            ):
                return False
    return True


def plan(db, body, user):
    from app.api.v2 import definitions as studio

    data = json.loads(body.package) if isinstance(body.package, str) else body.package
    rows = validate_package(data)
    tenants = {t: studio.db_for(t) for t in set(body.tenant_ids)}
    resources = options(db, tenants, rows)
    for src, dst in body.mappings.items():
        if src not in resources or dst not in resources[src]["choices"]:
            raise GraphError(f"Destination unavailable or incompatible: {dst}")
    missing = [k for k, v in resources.items() if body.mappings.get(k, k) not in v["choices"]]
    occupied = {} if not isinstance(body, Commit) else {"import_id": {"$ne": body.token}}
    taken = {
        kind: set(db.workflow_definitions.distinct("code", {"kind": kind, **occupied}))
        for kind in ("workflow", "playbook", "agent")
    }
    targets, drafts, actions = {}, [], []
    for key, row in rows.items():
        root = key == data["root"]
        kind, original = row["kind"], row["code"]
        config = rewrite(row, targets, body.mappings)
        digest = executable(kind, config)
        code = available(original, taken[kind])
        if root and body.code is not None:
            code = body.code
            if not CODE.fullmatch(code) or code in taken[kind]:
                raise GraphError("Choose a valid, unused root code")
        conflict = None
        match = None
        if not root:
            candidates = db.workflow_definitions.find(
                {
                    "kind": kind,
                    "deleted_at": None,
                    "enabled": True,
                    "$or": [{"code": original}, {"provenance.code": original}],
                }
            )
            for current in sorted(candidates, key=lambda x: (x["code"] != original, x["code"])):
                active = current.get("active_revision")
                if not active and not current.get("provenance"):
                    continue
                local = lookup(db, kind, current["code"], active)
                if not local:
                    continue
                if executable(kind, local["configuration"]) != digest:
                    if current["code"] == original:
                        conflict = local["configuration"]
                    continue
                if not set(tenants).issubset(current["tenant_ids"]):
                    continue
                if not matching_children(db, current, local, tenants, row, targets):
                    conflict = local["configuration"]
                    continue
                if current["code"] in {t["code"] for t in targets.values() if t["kind"] == kind}:
                    continue
                match = local
                code = current["code"]
                break
        target = {"kind": kind, "code": code, "revision": match.get("revision") if match else None}
        targets[key] = {**target, "children": list(row["references"].values()), "digest": digest}
        taken[kind].add(code)
        action = {**target, "source": key, "action": "reuse" if match else "create", "digest": digest}
        if match:
            action["version"] = current["draft_version"]
        if conflict and not match:
            action.update(local=conflict, incoming=config)
        actions.append(action)
        if not match:
            pending = {
                slot: targets[row["references"][slot]]["code"]
                for slot, _, _, revision in references(kind, row["configuration"])
                if revision and not targets[row["references"][slot]]["revision"]
            }
            drafts.append(
                {
                    "kind": kind,
                    "code": code,
                    "name": (body.name if root else None) or row["name"],
                    "description": row["description"],
                    "tenant_ids": sorted(tenants),
                    "enabled": True,
                    "draft_version": 1,
                    "updated_by": user.user_id,
                    "configuration": config,
                    "provenance": {
                        "package": data["checksum"],
                        "code": original,
                        "source": key,
                        "pending_pins": pending,
                    },
                }
            )
    drafts[-1]["provenance"]["publish_order"] = [
        {"kind": a["kind"], "code": a["code"]} for a in actions if not a["revision"]
    ]
    result = {"actions": actions, "resources": resources, "missing": missing, "root": target}
    result["token"] = checksum([result, drafts, data["checksum"], user.user_id])
    return result, drafts


def checked_plan(db, body, user):
    try:
        return plan(db, body, user)
    except GraphError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (
        TypeError,
        ValueError,
        KeyError,
        AttributeError,
        IndexError,
        RecursionError,
        OverflowError,
    ) as exc:
        raise HTTPException(422, "Malformed package") from exc


@router.post("/import/preview")
def preview(body: Transfer, user=platform_admin):
    from app.api.v2 import definitions as studio

    result, _ = checked_plan(studio.platform(), body, user)
    log.info("Definition preview user=%s token=%s", user.user_id, result["token"])
    return result


def discard_staging(db, attempt, *, cutoff=None):
    """Only the current staging attempt can be abandoned, never a ready import."""
    jobs = db.workflow_imports
    guard = {**attempt, "state": "staging"}
    if cutoff is not None:
        guard["created"] = {"$lt": cutoff}
    jobs.update_one(guard, {"$set": {"state": "conflict"}})
    conflict = {**attempt, "state": "conflict"}
    if jobs.find_one(conflict, {"_id": 1}):
        db.workflow_definitions.delete_many(
            {"import_id": attempt["_id"], "import_attempt": attempt["attempt"], "staged": True}
        )
        jobs.delete_one(conflict)


def finish_ready(db, attempt):
    ready = {**attempt, "state": "ready"}
    if not db.workflow_imports.find_one(ready, {"_id": 1}):
        return
    db.workflow_definitions.update_many(
        {"import_id": attempt["_id"], "import_attempt": attempt["attempt"], "staged": True},
        {"$unset": {"deleted_at": "", "staged": ""}},
    )
    db.workflow_imports.update_one(ready, {"$set": {"state": "complete"}, "$unset": {"drafts": ""}})


def recover_imports(db):
    cutoff = datetime.now(UTC) - timedelta(hours=1)
    query = {"state": {"$in": ["staging", "ready", "conflict"]}, "created": {"$lt": cutoff}}
    for job in db.workflow_imports.find(query, {"attempt": 1, "state": 1}):
        attempt = {"_id": job["_id"], "attempt": job.get("attempt")}
        if job["state"] == "ready":
            finish_ready(db, attempt)
        else:
            discard_staging(db, attempt, cutoff=cutoff)
        log.info("Recovered definition import token=%s state=%s", job["_id"], job["state"])


async def recovery_loop():
    from app.api.v2 import definitions as studio

    while True:
        try:
            await asyncio.to_thread(lambda: recover_imports(studio.platform()))
        except Exception:
            log.exception("Definition import recovery failed")
        await asyncio.sleep(900)


@router.post("/import/commit")
def commit(body: Commit, user=platform_admin):
    from app.api.v2 import definitions as studio

    db = studio.platform()
    jobs = db.workflow_imports
    definitions = db.workflow_definitions
    token = body.token
    request_id = checksum([body.model_dump(), user.user_id])
    job = jobs.find_one({"_id": token})
    if job and job["state"] == "conflict":
        discard_staging(db, {"_id": token, "attempt": job.get("attempt")})
        job = jobs.find_one({"_id": token})
    if not job:
        try:
            result, drafts = checked_plan(db, body, user)
        except HTTPException as exc:
            raise HTTPException(409, "Import changed. Refresh preview.") from exc
        if result["token"] != token:
            raise HTTPException(409, "Import changed. Refresh preview.")
        # One durable staging record supports standalone MongoDB without transactions.
        jobs.update_one(
            {"_id": token},
            {
                "$setOnInsert": {
                    "request": request_id,
                    "attempt": uuid4().hex,
                    "drafts": drafts,
                    "root": result["root"],
                    "created": datetime.now(UTC),
                    "state": "staging",
                }
            },
            upsert=True,
        )
        job = jobs.find_one({"_id": token})
    if not job or job["request"] != request_id or job["state"] == "conflict":
        raise HTTPException(409, "Import changed. Refresh preview.")
    attempt = {"_id": token, "attempt": job.get("attempt")}
    reservation = {"import_id": token, "import_attempt": attempt["attempt"]}
    if job["state"] == "staging":
        # Renew the staging lease before touching reservations. Recovery may
        # have observed the old timestamp but must still win the guarded update.
        lease = jobs.update_one(
            {**attempt, "state": "staging"}, {"$set": {"created": datetime.now(UTC)}}
        )
        if not lease.matched_count:
            if jobs.find_one({**attempt, "state": {"$in": ["ready", "complete"]}}):
                return commit(body, user)
            raise HTTPException(409, "Import expired. Refresh preview.")
        for draft in job["drafts"]:
            try:
                definitions.update_one(
                    {"kind": draft["kind"], "code": draft["code"], **reservation},
                    {
                        "$setOnInsert": {
                            **draft,
                            "deleted_at": job["created"],
                            "staged": True,
                            "updated_at": job["created"],
                        }
                    },
                    upsert=True,
                )
            except DuplicateKeyError as exc:
                if definitions.find_one({"kind": draft["kind"], "code": draft["code"], **reservation}):
                    continue
                discard_staging(db, attempt)
                raise HTTPException(409, "Definition reserved. Refresh preview.") from exc
        # Re-read grants, resources and dependencies after reserving the new codes.
        try:
            refreshed, _ = checked_plan(db, body, user)
        except HTTPException:
            refreshed = {}
        if refreshed.get("token") != token:
            discard_staging(db, attempt)
        else:
            jobs.update_one({**attempt, "state": "staging"}, {"$set": {"state": "ready"}})
        if not jobs.find_one({**attempt, "state": {"$in": ["ready", "complete"]}}, {"_id": 1}):
            definitions.delete_many({**reservation, "staged": True})
            raise HTTPException(409, "Destination changed. Refresh preview.")
    finish_ready(db, attempt)
    log.info("Definition import user=%s token=%s", user.user_id, token)
    root = lookup(db, job["root"]["kind"], job["root"]["code"])
    if not root or root.get("import_id") != token:
        raise HTTPException(409, "Imported root unavailable")
    root.pop("_id")
    return root
