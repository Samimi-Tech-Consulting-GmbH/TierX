"""Tenant-local, bounded evidence. Only the authenticated selection grants write targets."""

import re
from datetime import datetime, timedelta
from uuid import uuid5, NAMESPACE_URL
from tierx_workflows.graph import canonical, checksum, value_at
from tierx_workflows.safety import sanitize
from app.workflows.tools import NodeFailure, now
from app.db.mongodb import get_database

FIELDS = {
    "alerts": "alert_id cluster_id alert_type source_system normalized_payload severity status created_at verdict",
    "clusters": "cluster_id status severity assigned_to clustering_status alert_count lead_alert_id created_at last_seen correlation_basis",
}


def references(run, nodes):
    refs = {
        kind: list(run.get("inherited_refs", run.get("selection", {})).get(kind, []))
        for kind in FIELDS
    }

    def collect(branch):
        if not isinstance(branch, dict):
            return
        for key, node in branch.items():
            if not isinstance(node, dict):
                continue
            if key == "branches":
                for child in node.values():
                    collect(child)
            output = node.get("output")
            if isinstance(output, dict):
                for kind, ids in output.get("record_refs", {}).items():
                    if kind in refs:
                        refs[kind].extend(ids)

    collect(nodes)
    for name in refs:
        refs[name] = list(dict.fromkeys(refs[name]))
        if len(refs[name]) > 1000:
            raise NodeFailure("CONTEXT_RECORD_LIMIT")
    return refs


async def materialize(db, refs):
    result = {}
    for name, ids in refs.items():
        field = FIELDS[name].split()[0]
        projection = {key: 1 for key in FIELDS[name].split()}
        projection["_id"] = 0
        records = (
            await db[name].find({field: {"$in": ids}}, projection).to_list(len(ids))
            if ids
            else []
        )
        indexed = {item[field]: item for item in records}
        result["correlations" if name == "clusters" else name] = sanitize(
            [indexed[i] for i in ids if i in indexed]
        )
    if len(canonical(result)) > 1024 * 1024:
        raise NodeFailure("CONTEXT_EVIDENCE_TOO_LARGE")
    return result


async def search(db, run, node, context):
    cfg = node["config"]
    name = "alerts" if node["type"] == "search_alerts" else "clusters"
    limit = cfg.get("limit", 50)
    filters = {
        **cfg.get("filters", {}),
        **{
            key: value_at(context, path)
            for key, path in cfg.get("filter_paths", {}).items()
        },
    }
    query = {}
    for field, value in filters.items():
        if type(value) not in (int, float, str) or len(str(value)) > 512:
            raise NodeFailure("INVALID_SEARCH_VALUE")
        if field == "q":
            if "since_hours" not in filters and "created_after" not in filters:
                query.setdefault("created_at", {})["$gte"] = run[
                    "created_at"
                ] - timedelta(days=30)
            query["$or"] = [
                {key: {"$regex": re.escape(str(value)), "$options": "i"}}
                for key in FIELDS[name].split()
                + ["normalized_payload.title", "normalized_payload.description"]
                if key
                not in {
                    "normalized_payload",
                    "created_at",
                    "last_seen",
                    "alert_count",
                    "correlation_basis",
                }
            ]
        elif field in {"created_before", "created_after", "since_hours"}:
            try:
                if field == "since_hours" and not 0 < float(value) <= 8760:
                    raise ValueError()
                instant = (
                    run["created_at"] - timedelta(hours=float(value))
                    if field == "since_hours"
                    else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
                )
            except (ValueError, OverflowError):
                raise NodeFailure("INVALID_SEARCH_TIME")
            query.setdefault("created_at", {})[
                "$lt" if field == "created_before" else "$gte"
            ] = instant
        elif field == "alert_id" and name == "clusters":
            query["alert_ids"] = value
        elif field in FIELDS[name].split():
            query[field] = value
        else:
            raise NodeFailure("UNSUPPORTED_SEARCH_FILTER")
    key = FIELDS[name].split()[0]
    rows = (
        await db[name]
        .find(query, {key: 1})
        .sort([("created_at", -1), (key, 1)])
        .limit(limit + 1)
        .to_list(limit + 1)
    )
    ids = [row[key] for row in rows[:limit]]
    refs = {name: ids}
    truncated = len(rows) > limit
    if cfg.get("include_members") and ids:
        members = (
            await db.alerts.find({"cluster_id": {"$in": ids}}, {"alert_id": 1})
            .sort("alert_id", 1)
            .limit(201)
            .to_list(201)
        )
        refs["alerts"] = [m["alert_id"] for m in members[:200]]
        truncated |= len(members) > 200
    return {"record_refs": refs, "count": len(ids), "truncated": truncated}


async def create_alert(db, run, cfg, context):
    if run.get("parent_run_id"):
        raise NodeFailure("ROOT_WORKFLOW_REQUIRED")
    value = value_at(context, cfg["input_path"])
    if not isinstance(value, dict) or len(canonical(value)) > 262144:
        raise NodeFailure("INVALID_ALERT_PAYLOAD")
    if not await get_database().tenants.find_one(
        {
            "tenant_id": run["tenant_id"],
            "status": "ACTIVE",
            "allowed_source_systems": cfg["source_system"],
        }
    ):
        raise NodeFailure("SOURCE_NOT_ALLOWED")
    aid = str(uuid5(NAMESPACE_URL, "tierx:created:" + run["run_id"]))
    schema = await db.alert_type_schemas.find_one(
        {"alert_type": cfg["alert_type"], "is_active": True, "deleted_at": None},
        {"_id": 0},
        sort=[("version", -1)],
    )
    alert = {
        "test_run": run.get("test_run", False),
        "alert_id": aid,
        "tenant_id": run["tenant_id"],
        "run_id": run["run_id"],
        "created_at": now(),
        "source_system": cfg["source_system"],
        "alert_type": cfg["alert_type"],
        "raw_payload": sanitize(value),
        "status": "RECEIVED",
        "workflow_format": "2.0",
        "cohort": run["cohort"],
        "kafka_state": "RECEIVED",
    }
    await db.alerts.update_one({"alert_id": aid}, {"$setOnInsert": alert}, upsert=True)
    await db.v2_runs.update_one(
        {"run_id": run["run_id"]},
        {"$set": {"alert_id": aid, "resources.active_schema": schema}},
    )
    return {"alert_id": aid}


async def append_analysis(db, run, job, cfg, context):
    ids = run.get("selection", {}).get("alerts", [])
    if not ids or await db.alerts.count_documents({"alert_id": {"$in": ids}}) != len(
        ids
    ):
        raise NodeFailure("SELECTED_ALERTS_REQUIRED")
    value = sanitize(value_at(context, cfg["input_path"]))
    if not isinstance(value, dict) or len(canonical(value)) > 262144:
        raise NodeFailure("ANALYSIS_RESULT_REQUIRED")
    for aid in ids:
        identity = checksum([job["job_id"], aid, "append"])
        record = {
            "analysis_id": identity,
            "alert_id": aid,
            "run_id": run["run_id"],
            "root_run_id": run.get("root_run_id", run["run_id"]),
            "created_by": run["created_by"],
            "definition_ref": run["definition_ref"],
            "result": value,
            "created_at": now(),
            "release_version": run["release_version"],
            "release_sha": run["release_sha"],
            "persistence_state": "APPENDED",
        }
        await db.v2_alert_analyses.update_one(
            {"_id": identity}, {"$setOnInsert": record}, upsert=True
        )
    return {"appended": len(ids), "alert_ids": ids}
