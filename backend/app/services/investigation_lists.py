"""Shared list projections and manual cluster membership."""

from datetime import datetime, timezone
import re
from uuid import uuid4

from fastapi import HTTPException
from app.core.alert_metrics import severity_from_alert, severity_expression

RANK = ["UNKNOWN", "LOW", "MEDIUM", "HIGH", "CRITICAL"]


def group_alerts(db, tenant, actor, ids, name=None, cid=None):
    now = datetime.now(timezone.utc)
    existing = None
    if cid:
        existing = db.clusters.find_one(
            {"cluster_id": cid, "tenant_id": tenant, "manual": True}
        )
        if not existing:
            raise HTTPException(404, "Manual cluster not found")
    elif not (name or "").strip():
        raise HTTPException(422, "Name required")
    old = existing["alert_ids"] if existing else []
    members = list(dict.fromkeys([*old, *ids]))
    if len(members) > 1000:
        raise HTTPException(422, "Manual clusters support up to 1000 members")
    alerts = list(
        db.alerts.find(
            {"alert_id": {"$in": members}},
            {"alert_id": 1, "severity": 1, "normalized_payload": 1},
        )
    )
    if len(alerts) != len(members):
        raise HTTPException(404, "Alert unavailable in this tenant")
    event = {"at": now, "actor": actor, "added": members[len(old) :]}
    severity = max(
        map(severity_from_alert, alerts),
        key=lambda v: RANK.index(v) if v in RANK else 0,
    )
    fields = {
        "alert_ids": members,
        "alert_count": len(members),
        "severity": {"max": severity},
        "last_seen": now,
        "updated_at": now,
        "clustering_status": "MANUAL",
    }
    if not existing:
        cid = str(uuid4())
        db.clusters.insert_one(
            {
                **fields,
                "cluster_id": cid,
                "tenant_id": tenant,
                "workflow_format": "2.0",
                "manual": True,
                "name": name.strip(),
                "lead_alert_id": members[0],
                "status": "OPEN",
                "created_at": now,
                "first_seen": now,
                "analysis_type": "CLUSTER",
                "is_open_for_grouping": False,
                "debounce_expires_at": now,
                "grouping_window_expires_at": now,
                "membership_events": [event],
            }
        )
    elif event["added"]:
        result = db.clusters.update_one(
            {"_id": existing["_id"], "alert_ids": old},
            {"$set": fields, "$push": {"membership_events": event}},
        )
        if not result.matched_count:
            raise HTTPException(409, "Membership changed. Refresh and retry.")
    return {
        "cluster_id": cid,
        "name": existing["name"] if existing else name.strip(),
        "added": len(event["added"]),
    }


def page(db, tenant, kind, opts, skip, limit):
    cluster = kind == "clusters"
    key = "cluster_id" if cluster else "alert_id"
    match = {}
    if opts.status:
        match["status"] = re.compile(
            "^" + re.escape(opts.status.replace(" ", "_")) + "$", re.I
        )
    if opts.source and not cluster:
        match["source_system"] = re.compile(re.escape(opts.source), re.I)
    if opts.manual is not None and cluster:
        match["manual"] = True if opts.manual else {"$ne": True}
    if opts.q:
        keys = (
            [key, "name", "correlation_group", "lead_alert_id", "alert_ids"]
            if cluster
            else [
                key,
                "alert_type",
                "source_system",
                "normalized_payload.title",
                "normalized_payload.event.title",
            ]
        )
        match["$or"] = [{k: re.compile(re.escape(opts.q), re.I)} for k in keys]
    stages = [{"$match": match}]
    if cluster:
        stages.append(
            {
                "$set": {
                    "at": {
                        "$max": [
                            "$updated_at",
                            "$last_seen",
                            "$last_cluster_analysis_at",
                            "$created_at",
                        ]
                    },
                    "count": {"$ifNull": ["$cluster_analysis_count", 0]},
                    "outcome": "$latest_cluster_verdict",
                    "level": "$severity.max",
                }
            }
        )
    else:
        stages += [
            {
                "$set": {
                    "at": "$created_at",
                    "outcome": {
                        "$ifNull": [
                            "$alert_analysis.verdict",
                            {
                                "$ifNull": [
                                    "$alert_analysis.result.verdict",
                                    "$alert_analysis.result.final_verdict",
                                ]
                            },
                        ]
                    },
                    "level": severity_expression(),
                }
            }
        ]
    where = {}
    if opts.after:
        where["at"] = {"$gte": opts.after}
    if opts.verdict:
        where["outcome"] = re.compile(re.escape(opts.verdict.replace(" ", "_")), re.I)
    if opts.severity:
        where["level"] = re.compile("^" + re.escape(opts.severity) + "$", re.I)
    if where:
        stages.append({"$match": where})
    stages.append(
        {
            "$project": {
                key: 1,
                "at": 1,
                "name": 1,
                "alert_type": 1,
                "source_system": 1,
                "correlation_group": 1,
                "alert_count": 1,
                "manual": 1,
                "level": 1,
                "outcome": 1,
                "status": 1,
                "count": 1,
                "normalized_payload.title": 1,
            }
        }
    )
    rows = [{"$sort": {"at": -1, key: 1}}, {"$skip": skip}, {"$limit": limit}]
    rows.append(
        {
            "$project": {
                "_id": 0,
                key: 1,
                "at": 1,
                "name": 1,
                "alert_type": 1,
                "source_system": 1,
                "correlation_group": 1,
                "alert_count": 1,
                "manual": 1,
                "level": 1,
                "outcome": 1,
                "status": 1,
                "count": 1,
                "title": "$normalized_payload.title",
            }
        }
    )
    stages.append({"$facet": {"items": rows, "total": [{"$count": "n"}]}})
    data = next(db[kind].aggregate(stages, allowDiskUse=True))
    if not cluster and data["items"]:
        counts = {row["alert_id"]: 0 for row in data["items"]}
        for group in db.clusters.find(
            {"alert_ids": {"$in": list(counts)}}, {"alert_ids": 1}
        ):
            for aid in set(group["alert_ids"]).intersection(counts):
                counts[aid] += 1
        for row in data["items"]:
            row["count"] = counts[row["alert_id"]]
    for row in data["items"]:
        row["tenant_id"] = tenant
    return (data["total"] or [{"n": 0}])[0]["n"], data["items"]
