"""Evaluate the current minute only. The run itself is the durable occurrence claim."""

import logging
from datetime import timedelta, timezone
from uuid import NAMESPACE_URL, uuid5

from tierx_runtime import env_value
from tierx_workflows.graph import checksum
from tierx_workflows.triggers import entry, creates, next_time

log = logging.getLogger(__name__)


async def tick(platform, db, tenant, now):
    minute = now.replace(second=0, microsecond=0)
    tid = tenant["tenant_id"]
    query = {
        "kind": "workflow",
        "enabled": True,
        "deleted_at": None,
        "tenant_ids": tid,
        "schedule_enabled": True,
    }
    success = True
    for definition in await platform.workflow_definitions.find(
        query, {"code": 1, "active_revision": 1}
    ).to_list(None):
        code = definition["code"]
        try:
            revision = await db.v2_revisions.find_one(
                {
                    "flow_id": "workflow:" + code,
                    "revision": definition["active_revision"],
                }
            )
            cfg = entry(revision["graph"])
            published = revision["published_at"]
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
            if (
                published > minute
                or cfg.get("trigger") != "schedule"
                or not cfg.get("schedule_enabled")
                or next_time(cfg, minute - timedelta(minutes=1)) != minute
            ):
                continue
            identity = str(
                uuid5(
                    NAMESPACE_URL, f"tierx:schedule:{tid}:{code}:{minute.isoformat()}"
                )
            )
            if await db.v2_runs.find_one({"run_id": identity}, {"_id": 1}):
                continue
            payload = {"raw_payload": cfg.get("input", {})}
            snapshots = revision["resources"].copy()
            snapshots["tenant_settings"] = tenant.get("settings") or {}
            snapshots["system_prompt"] = await platform.prompt_templates.find_one(
                {"template_id": "TIERX_ANALYSIS_DEFAULT", "is_active": True},
                {"_id": 0},
                sort=[("version", -1)],
            )
            alert_id = None
            if creates(cfg):
                if cfg["source_system"] not in tenant.get("allowed_source_systems", []):
                    raise ValueError("Source not permitted")
                alert_id = str(uuid5(NAMESPACE_URL, "tierx:alert:" + identity))
                payload.update(
                    source_system=cfg["source_system"],
                    alert_type=cfg["alert_type"],
                    timestamp=minute.isoformat(),
                )
                snapshots["active_schema"] = await db.alert_type_schemas.find_one(
                    {
                        "alert_type": cfg["alert_type"],
                        "is_active": True,
                        "deleted_at": None,
                    },
                    {"_id": 0},
                    sort=[("version", -1)],
                )
            row = {
                "run_id": identity,
                "root_run_id": identity,
                "tenant_id": tid,
                "alert_id": alert_id,
                "flow_id": revision["flow_id"],
                "definition_code": code,
                "definition_ref": revision["bundle"]["root"],
                "revision": revision["revision"],
                "bundle": revision["bundle"],
                "graph": revision["graph"],
                "resources": snapshots,
                "cohort": "workflow-runtime",
                "input": payload,
                "trigger_type": "schedule",
                "scheduled_at": minute,
                "created_by": "scheduler",
                "state": "PENDING",
                "created_at": now,
                "payload_sha256": checksum(payload),
                "depth": 0,
                "max_calls": 100,
                "release_version": env_value("app_release_version") or "development",
                "release_sha": env_value("app_release_sha") or "development",
            }
            await db.v2_runs.update_one(
                {"run_id": identity}, {"$setOnInsert": row}, upsert=True
            )
        except Exception as exc:
            success = False
            log.warning(
                "Schedule evaluation failed: tenant=%s workflow=%s error=%s",
                tid,
                code,
                type(exc).__name__,
            )

    return success
