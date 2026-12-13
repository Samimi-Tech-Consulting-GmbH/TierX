"""Portable definition graphs. Never serialize runtime resources or database rows."""

from copy import deepcopy

from tierx_workflows.definitions import (
    CODE,
    KINDS,
    agent_graph,
    references,
    validate_definition,
    validate_parallel_effects,
)
from tierx_workflows.graph import GraphError, canonical, checksum

FORMAT = "tierx-definition-package"
LIMIT = 4 * 1024 * 1024


def identity(row):
    version = row.get("revision") or f"draft-{row['draft_version']}"
    return f"{row['kind']}:{row['code']}@{version}"


def pack(root, version, resolve):
    rows = {}
    missing = set()

    def visit(row, path):
        key = identity(row)
        if key in rows:
            return key
        if len(path) > 3 or len(rows) >= 100:
            raise GraphError("Exceeded definition depth or count")
        config = validate_definition(row["kind"], row["configuration"])
        item = {k: row[k] for k in ("kind", "code", "name")}
        field = "revision" if "revision" in row else "draft_version"
        item.update(
            {field: row[field]},
            description=row.get("description", ""),
            configuration=config,
            checksum=checksum(config),
            references={},
        )
        rows[key] = item
        for slot, kind, code, rev in references(row["kind"], config):
            if rev is not None and (type(rev) is not int or not 0 < rev < 2**63):
                raise GraphError("Invalid pinned revision")
            try:
                child = resolve(key, slot, kind, code, rev)
            except GraphError:
                missing.add(f"{kind}:{code}@{rev or 'active'}")
                continue
            item["references"][slot] = visit(child, path + [key])
        return key

    root_id = visit(root, [])
    if missing:
        raise GraphError("Unavailable dependencies: " + ", ".join(sorted(missing)))
    data = {
        "format": FORMAT,
        "format_version": "1.0",
        "tierx_version": version,
        "root": root_id,
        "definitions": list(rows.values()),
        "required_resources": manifest(rows),
    }
    data["checksum"] = checksum(data)
    validate_package(data)
    return data


def graph(row):
    cfg = row["configuration"]
    return agent_graph(cfg) if row["kind"] == "agent" else cfg


def validate_package(data):
    if (
        set(data)
        != {
            "format",
            "format_version",
            "tierx_version",
            "root",
            "definitions",
            "required_resources",
            "checksum",
        }
        or data["format"] != FORMAT
        or data["format_version"] != "1.0"
        or not isinstance(data["tierx_version"], str)
        or not isinstance(data["definitions"], list)
        or not 1 <= len(data["definitions"]) <= 100
    ):
        raise GraphError("Unsupported package format or definition count")
    if len(canonical(data)) > LIMIT:
        raise GraphError("Package exceeds 4 MiB")
    if checksum({k: v for k, v in data.items() if k != "checksum"}) != data["checksum"]:
        raise GraphError("Package checksum mismatch")
    rows = {}
    for item in data["definitions"]:
        field = "revision" if "revision" in item else "draft_version"
        if (
            set(item)
            != {"kind", "code", "name", "description", "configuration", "references", "checksum", field}
            or item["kind"] not in KINDS
            or not CODE.fullmatch(item["code"])
            or type(item[field]) is not int
            or not 0 < item[field] < 2**63
            or not isinstance(item["name"], str)
            or not 1 <= len(item["name"]) <= 128
            or not isinstance(item["description"], str)
            or len(item["description"]) > 4096
            or not isinstance(item["references"], dict)
        ):
            raise GraphError("Invalid definition fields")
        key = identity(item)
        if key in rows or (key != data["root"] and field != "revision"):
            raise GraphError("Duplicate identity or unpublished dependency")
        config = validate_definition(item["kind"], item["configuration"])
        if checksum(config) != item["checksum"] or checksum(item["configuration"]) != item["checksum"]:
            raise GraphError(f"Configuration checksum mismatch: {key}")
        rows[key] = item
    if data["root"] not in rows or rows[data["root"]]["kind"] == "agent":
        raise GraphError("Expected workflow or playbook root")
    ordered = {}
    heights = {}

    def visit(key, path):
        base = key.split("@")[0]
        if len(path) > 3 or base in path:
            raise GraphError("Recursive or excessively nested package")
        if key in ordered:
            return heights[key]
        item = rows[key]
        refs = item["references"]
        slots = references(item["kind"], item["configuration"])
        if set(refs) != {slot for slot, *_ in slots}:
            raise GraphError(f"Incorrect dependency slots: {key}")
        height = 0
        for slot, kind, code, revision in slots:
            target = rows.get(refs[slot])
            if (
                not target
                or (target["kind"], target["code"]) != (kind, code)
                or revision is not None
                and (type(revision) is not int or target.get("revision") != revision)
            ):
                raise GraphError(f"Incorrect reference: {key} / {slot}")
            height = max(height, 1 + visit(refs[slot], path + [base]))
        if height > 3:
            raise GraphError("Exceeded three nested calls")
        ordered[key] = item
        heights[key] = height
        return height

    visit(data["root"], [])
    if len(rows) != len(ordered) or manifest(rows) != data["required_resources"]:
        raise GraphError("Unreachable definition or incorrect resource manifest")
    bundle = {k: {**v, "graph": graph(v)} for k, v in rows.items()}
    validate_parallel_effects(bundle)
    return ordered


def resource_slots(row):
    for node in graph(row)["nodes"]:
        cfg, kind = node.get("config", {}), node["type"]
        for field, resource in (
            ("schema_id", "schema"),
            ("profile_code", "profile"),
            ("connection_code", "jira"),
            ("python_tool_code", "python"),
            ("connector_code", "connector"),
        ):
            if (
                field == "profile_code"
                and kind == "playbook_selector"
                and cfg.get("mode", "static") == "static"
            ):
                continue
            if cfg.get(field):
                suffix = ":" + cfg["tool_name"] if field == "connector_code" else ""
                yield node, field, resource + ":" + cfg[field] + suffix
        for index, tool in enumerate(cfg.get("tools", [])):
            if tool.startswith(("connector:", "python:")):
                yield node, index, tool
        if kind in {"kb_deterministic", "kb_semantic"} or "knowledge_base" in cfg.get("tools", []):
            yield node, None, "kb:tenant"


def manifest(rows):
    return sorted({ref for row in rows.values() for _, _, ref in resource_slots(row)})


def rewrite(row, targets, mappings):
    row = deepcopy(row)
    for node, field, ref in resource_slots(row):
        dest = mappings.get(ref, ref)
        if dest == ref:
            continue
        cfg = node["config"]
        if isinstance(field, int):
            cfg["tools"][field] = dest
        elif field == "connector_code":
            _, cfg[field], cfg["tool_name"] = dest.split(":", 2)
        elif field:
            cfg[field] = dest.split(":", 1)[1]
    for node in graph(row)["nodes"]:
        cfg, nid = node.get("config", {}), node["id"]
        if node["type"] in {"playbook_call", "agent"}:
            target = targets[row["references"][nid]]
            cfg["definition_code"] = target["code"]
            if "revision" in cfg:
                if target.get("revision"):
                    cfg["revision"] = target["revision"]
                else:
                    cfg.pop("revision")
        if node["type"] == "playbook_selector":

            def mapped(code, nid=nid):
                return targets[row["references"][f"{nid}:playbook:{code}"]]["code"]

            cfg["fallback"] = mapped(cfg["fallback"])
            if cfg.get("mode", "static") != "model_only" and "mappings" in cfg:
                cfg["mappings"] = {k: mapped(v) for k, v in cfg["mappings"].items()}
            if cfg.get("mode", "static") != "static" and "candidates" in cfg:
                cfg["candidates"] = [mapped(c) for c in cfg["candidates"]]
        for idx, tool in enumerate(cfg.get("tools", [])):
            if tool.startswith(("agent:", "playbook:")):
                target = targets[row["references"][f"{nid}:{tool}"]]
                cfg["tools"][idx] = target["kind"] + ":" + target["code"]
    return validate_definition(row["kind"], row["configuration"])


def executable(kind, config):
    config = deepcopy(config)
    if kind != "agent":
        config.pop("viewport", None)
        for node in config["nodes"]:
            node.pop("label", None)
            node.pop("position", None)
    return checksum(config)
