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
    query = {
        "tenant_id": tenant_id,
        "parent_run_id": {"$in": [None, ""]},
        "graph.format_version": "2.0",
    }
    original = record.get("alert_analysis") or {}
    if cluster:
        query["selection.clusters"] = record["cluster_id"]
    else:
        query["alert_id"] = record["alert_id"]
        # The embedded result is authoritative. Never promote a manual append.
        if original.get("root_run_id"):
            query["run_id"] = original["root_run_id"]
        elif record.get("run_id"):
            query["run_id"] = record["run_id"]
    projection = {
        key: 1
        for key in (
            "run_id",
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
    order = -1 if cluster else 1
    total = db.v2_runs.count_documents(query)
    if not cluster:
        total = min(1, total)
    runs = (
        list(
            db.v2_runs.find(query, projection)
            .sort([("created_at", order), ("run_id", order)])
            .skip(skip)
            .limit(limit if cluster else 1)
        )
        if skip < total
        else []
    )
    by_root = {r["run_id"]: [] for r in runs}
    if runs:
        source = db.v2_cluster_analyses if cluster else db.v2_alert_analyses
        match = {
            "root_run_id": {"$in": list(by_root)},
            "persistence_state": {"$nin": ["APPENDED", "DISCARDED"]},
        }
        key = "cluster_id" if cluster else "alert_id"
        match[key] = record[key]
        fields = {
            k: 1
            for k in (
                key,
                "root_run_id",
                "result",
                "definition_ref",
                "created_at",
                "analysis_id",
                "model",
                "verdict",
            )
        }
        rows = source.find(match, fields).sort(
            [("created_at", order), ("analysis_id", order)]
        )
        if not cluster:
            rows = (
                [{k: original[k] for k in fields if k in original}]
                if original
                else rows.limit(1)
            )
        for row in rows:
            row.pop("_id", None)
            root = row.pop("root_run_id", runs[0]["run_id"])
            row["result"] = result_view(row.get("result"))
            by_root[root].append(sanitize(row))
    for run in runs:
        run.pop("_id", None)
        selection = run.pop("selection", {}) or {}
        run["direct"] = True
        run["member_ids"] = (
            sorted(set(selection.get("alerts", [])) & set(record.get("alert_ids", [])))
            if cluster
            else []
        )
        records = by_root[run["run_id"]]
        output = run.pop("output", None)
        if cluster and not records and output is not None:
            records.append({"result": result_view(output)})
        run["analyses"] = records
    return {"items": runs, "total": total}
