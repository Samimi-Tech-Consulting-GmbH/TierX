"""Trigger policy shared by publication, submission and scheduling."""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import re
from .graph import GraphError, canonical

SEARCH = {"search_alerts", "search_correlations"}
FILTERS = {
    "status",
    "severity",
    "source_system",
    "alert_type",
    "alert_id",
    "cluster_id",
    "assigned_to",
    "clustering_status",
    "q",
    "since_hours",
    "created_after",
    "created_before",
}


def entry(graph):
    return next(n.get("config", {}) for n in graph["nodes"] if n["type"] == "entry")


def creates(cfg):
    return cfg.get("create_alert", cfg.get("trigger") not in ("manual", "schedule"))


def next_time(cfg, after=None):
    from croniter import croniter

    try:
        zone = ZoneInfo(cfg.get("timezone", "UTC"))
        expr = cfg["cron"]
        if (
            not isinstance(expr, str)
            or len(expr) > 128
            or len(expr.split()) != 5
            or not re.fullmatch(r"[0-9*/ ,\-]+", expr)
        ):
            raise ValueError()
        local = (after or datetime.now(timezone.utc)).astimezone(zone)
        iterator = croniter(
            expr, local.replace(tzinfo=None), max_years_between_matches=8
        )
        for _ in range(1500):
            wall = iterator.get_next(datetime)
            result = wall.replace(tzinfo=zone).astimezone(timezone.utc)
            if result.astimezone(zone).replace(
                tzinfo=None
            ) == wall and result > local.astimezone(timezone.utc):
                return result
    except (ValueError, TypeError, KeyError, OverflowError):
        pass
    raise GraphError("Use a valid numeric five-field cron and IANA timezone")


def validate_options(kind, cfg):
    if kind == "entry":
        if not isinstance(creates(cfg), bool):
            raise GraphError("Choose whether to create an alert")
        if cfg.get("trigger") == "schedule":
            next_time(cfg)
            if creates(cfg) and not all(
                isinstance(cfg.get(k), str) and cfg[k].strip()
                for k in ("source_system", "alert_type")
            ):
                raise GraphError("Scheduled alerts require source and alert type")
            if (
                not isinstance(cfg.get("schedule_enabled", False), bool)
                or not isinstance(cfg.get("input", {}), dict)
                or len(canonical(cfg.get("input", {}))) > 262144
            ):
                raise GraphError("Invalid schedule input or enabled setting")
    if kind in SEARCH:
        if (
            type(cfg.get("limit", 50)) is not int
            or not 1 <= cfg.get("limit", 50) <= 200
        ):
            raise GraphError("Search limit must be 1–200")
        for key in ("filters", "filter_paths"):
            fields = cfg.get(key, {})
            if (
                not isinstance(fields, dict)
                or set(fields) - FILTERS
                or any(type(v) not in (str, int, float) for v in fields.values())
            ):
                raise GraphError("Invalid search filters")
        if not isinstance(cfg.get("include_members", False), bool):
            raise GraphError("Invalid member setting")
    if kind in {"create_alert", "save_cluster_analysis"} and not isinstance(
        cfg.get("input_path"), str
    ):
        raise GraphError("An input path is required")
    if kind == "create_alert" and not all(
        isinstance(cfg.get(k), str) and cfg[k].strip() and len(cfg[k]) <= 64
        for k in ("source_system", "alert_type")
    ):
        raise GraphError("Source and alert type required")
    if "context_paths" in cfg:
        paths = cfg["context_paths"]
        if (
            not isinstance(paths, list)
            or not 1 <= len(paths) <= 32
            or not all(isinstance(p, str) and 0 < len(p) <= 512 for p in paths)
        ):
            raise GraphError("Select 1–32 evidence paths")
        if any(
            t in {"alert_evidence", "cluster_evidence", "knowledge_base"}
            for t in cfg.get("tools", [])
        ):
            raise GraphError("Context models cannot use alert-only tools")
