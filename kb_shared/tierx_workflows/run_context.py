"""Path-scoped workflow variables; no mutable run-wide state."""

import json
import re
from copy import deepcopy

from tierx_workflows.graph import canonical
from tierx_workflows.safety import sanitize, sensitive


NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,63}")
MISSING = object()


class ContextError(ValueError):
    pass


def valid_path(path):
    return isinstance(path, str) and 0 < len(path) <= 512 and all(path.split("."))


def lookup(value, path):
    parts = path.split(".")
    for index, key in enumerate(parts):
        if isinstance(value,list) and key.isdecimal() and int(key)<len(value):
            value=value[int(key)]
            continue
        if not isinstance(value, dict):
            return MISSING
        remaining = ".".join(parts[index:])
        if remaining in value:
            return value[remaining]
        value = value.get(key, MISSING)
    return value


def trigger_context(run):
    origin = run.get("source_reference") or {}
    data = {}
    if run.get("trigger_type"):
        data = {"type":run["trigger_type"],"input":sanitize(run.get("input",{}).get("raw_payload",{})),
                "scheduled_at":run.get("scheduled_at"),"test":run.get("test_run",False)}
    if origin.get("type") == "JIRA":
        return {**data,"jira": {key: origin[key] for key in ("issue_id", "issue_key", "project_key")
                         if isinstance(origin.get(key), str)}}
    return data


def values(records):
    return {name: record["value"] for name, record in records.items()}


def checked(records):
    if len(records) > 64 or len(canonical(values(records))) > 32768:
        raise ContextError("RUN_CONTEXT_LIMIT_EXCEEDED")
    return records


def assign(context, records, assignments, node_id, job_id):
    def remove_raw(value):
        if isinstance(value, dict):
            return {key: remove_raw(item) for key, item in value.items() if key != "raw_payload"}
        if isinstance(value, list):
            return [remove_raw(item) for item in value]
        return value

    writes = {}
    for name, spec in assignments.items():
        value = lookup(context, spec["path"]) if "path" in spec else spec["value"]
        if value is MISSING:
            raise ContextError("VARIABLE_SOURCE_MISSING")
        # Normalize dates and other canonical values consistently with persisted evidence.
        value = json.loads(canonical(remove_raw(sanitize(value))))
        writes[name] = {"value": value, "node_id": node_id, "job_id": job_id}
    checked({**records, **writes})
    return writes


def merge(base, branches):
    merged = deepcopy(base)
    changed = {}
    for branch in branches:
        for name, record in branch.items():
            if record == base.get(name):
                continue
            if name in changed and canonical(changed[name]["value"]) != canonical(record["value"]):
                raise ContextError("RUN_VARIABLE_CONFLICT")
            changed.setdefault(name, record)
    merged.update(changed)
    return checked(merged)


def validate_assignments(assignments):
    if not isinstance(assignments, dict) or not 1 <= len(assignments) <= 64:
        raise ContextError("Expected 1–64 variable assignments")
    for name, spec in assignments.items():
        if not isinstance(name, str) or not NAME.fullmatch(name) or sensitive(name) or name == "raw_payload":
            raise ContextError("Invalid variable name")
        if not isinstance(spec, dict) or set(spec) not in ({"path"}, {"value"}):
            raise ContextError("Use exactly one literal value or source path")
        if "path" in spec and not valid_path(spec["path"]):
            raise ContextError("Invalid variable source path")
