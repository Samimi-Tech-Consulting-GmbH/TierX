"""Join recorded analyses to tenant-local execution roots without rewriting old records."""

from tierx_workflows.graph import canonical
from tierx_workflows.safety import sanitize


def result_view(value):
    # The raw view is the result object only, never prompts or connector snapshots.
    def clean(item):
        if isinstance(item, dict):
            return {
                k: clean(v)
                for k, v in item.items()
                if k
                not in {
                    "raw_payload",
                    "prompt",
                    "prompt_footer",
                    "context_text",
                    "playbook_snapshot",
                    "resources",
                    "bundle",
                }
            }
        if isinstance(item, list):
            return [clean(v) for v in item]
        return item

    safe = clean(sanitize(value))
    if len(canonical(safe)) > 262144:
        return {"notice": "Result exceeds the display size limit"}
    return safe


def history(db, tenant_id, kind, record, skip, limit):
    cluster = kind == "clusters"
    ids = list(record.get("alert_ids") or []) if cluster else [record["alert_id"]]
    if cluster:
        ids = list(
            set(ids)
            | set(db.alerts.distinct("alert_id", {"cluster_id": record["cluster_id"]}))
        )
    matches = [{"alert_id": {"$in": ids}}, {"selection.alerts": {"$in": ids}}]
    if cluster:
        matches.append({"selection.clusters": record["cluster_id"]})
    query = {
        "tenant_id": tenant_id,
        "parent_run_id": {"$in": [None, ""]},
        "$or": matches,
        "graph.format_version": "2.0",
    }
    projection = {
        key: 1
        for key in (
            "run_id",
            "alert_id",
            "state",
            "created_at",
            "definition_ref",
            "test_run",
            "trigger_type",
            "completed_at",
            "selection",
            "output",
            "error.type",
        )
    }
    runs = list(
        db.v2_runs.find(query, projection)
        .sort([("created_at", -1), ("run_id", -1)])
        .skip(skip)
        .limit(limit)
    )
    by_root = {r["run_id"]: [] for r in runs}
    # Restrict evidence lookups to this page's roots. The membership check
    # below keeps records for other targets of a joint run out of this view.
    member_set = set(ids)
    if ids and runs:
        rows = db.v2_alert_analyses.find(
            {
                "root_run_id": {"$in": list(by_root)},
                "persistence_state": {"$ne": "DISCARDED"},
            },
            {
                "alert_id": 1,
                "root_run_id": 1,
                "result": 1,
                "definition_ref": 1,
                "created_at": 1,
                "analysis_id": 1,
                "model": 1,
                "verdict": 1,
            },
        ).sort([("created_at", -1), ("analysis_id", -1)])
        for row in rows:
            if row["alert_id"] not in member_set:
                continue
            row.pop("_id", None)
            root = row.pop("root_run_id")
            row["result"] = result_view(row.get("result"))
            by_root[root].append(sanitize(row))
    for run in runs:
        run.pop("_id", None)
        selection = run.pop("selection", {}) or {}
        run["direct"] = not cluster or record["cluster_id"] in selection.get(
            "clusters", []
        )
        run["member_ids"] = sorted(
            set(ids).intersection([run.get("alert_id"), *selection.get("alerts", [])])
        )
        records = by_root[run["run_id"]]
        output = run.pop("output", None)
        # A completion node frequently echoes an analysis or just its ID.
        # Prefer the stored result; use output for context-only executions.
        if not records and output is not None:
            records.append({"result": result_view(output)})
        run["analyses"] = records
    return {"items": runs, "total": db.v2_runs.count_documents(query)}
