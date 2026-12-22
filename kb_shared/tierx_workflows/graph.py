import hashlib
import ipaddress
import json
import math
import re
from datetime import datetime, timezone
from collections import defaultdict, deque

NODE_TYPES = {
    "entry","search_alerts","search_correlations","create_alert","save_cluster_analysis",
    "validation",
    "normalization",
    "fingerprint",
    "playbook",
    "knowledge_base",
    "enrichment_action",
    "correlation",
    "llm_analysis",
    "llm_tools",
    "decision",
    "fork",
    "join",
    "catch",
    "complete",
    "dead_letter",
    "playbook_call", "playbook_selector", "agent", "tool_call",
    "kb_deterministic", "kb_semantic", "persist_analysis", "notify_jira", "webhook", "python_tool",
    "set_variables", "jira_add_comment",
}
MODERN_NODE_TYPES = {"search_alerts","search_correlations","create_alert","save_cluster_analysis","playbook_call", "playbook_selector", "agent", "tool_call", "kb_deterministic", "kb_semantic", "persist_analysis", "notify_jira", "webhook", "python_tool", "set_variables", "jira_add_comment"}
MUTATIONS = {
    "kb_deterministic", "kb_semantic", "persist_analysis",
    "normalization",
    "fingerprint",
    "correlation",
    "llm_analysis",
    "playbook",
    "knowledge_base",
}
OPERATORS = {
    "eq",
    "ne",
    "exists",
    "in",
    "contains",
    "gt",
    "gte",
    "lt",
    "lte",
    "cidr_contains",
}
PORTS = {
    "decision": {"true", "false", "error"},
    "fork": None,
    "complete": set(),
    "dead_letter": set(),
}
CONFIG = {
    "entry": {"input_mode", "source_system", "alert_type", "timestamp_path", "trigger","create_alert","cron","timezone","input","schedule_enabled"},
    "search_alerts": {"filters","filter_paths","limit"},
    "search_correlations": {"filters","filter_paths","limit","include_members"},
    "create_alert": {"input_path","source_system","alert_type"},
    "save_cluster_analysis": {"input_path"},
    "validation": {"schema_id", "schema_version", "critical_fields", "field_mapping"},
    "normalization": {"schema_id", "schema_version", "field_mapping"},
    "fingerprint": {"fields", "window_hours"},
    "playbook": {"playbook_id", "version"},
    "knowledge_base": {"top_k", "retrieval_mode"},
    "enrichment_action": {"action_code"},
    "correlation": {"lookback_hours", "debounce_ms", "grouping_hours", "group"},
    "llm_analysis": {"profile_code", "prompt", "output_schema", "input_scope","context_paths"},
    "llm_tools": {
        "profile_code",
        "prompt",
        "output_schema",
        "tools",
        "max_rounds",
        "max_calls",
        "input_scope","context_paths",
    },
    "decision": {"path", "operator", "value"},
    "fork": {"branches", "join_id"},
    "join": {"fork_id"},
    "catch": {"replacement", "output_schema"},
    "complete": {"output_path", "output_schema"},
    "dead_letter": set(),
    "playbook_call": {"definition_code", "revision"},
    "agent": {"definition_code", "revision"},
    "playbook_selector": {"mode", "mappings", "candidates", "fallback", "profile_code", "threshold", "max_selected"},
    "tool_call": {"connector_code", "tool_name", "arguments", "argument_paths"},
    "python_tool": {"python_tool_code"},
    "kb_deterministic": {"top_k"},
    "kb_semantic": {"top_k"},
    "persist_analysis": {"input_path"},
    "notify_jira": {"input_path", "missing_origin"},
    "webhook": {"connector_code", "tool_name", "input_path", "data_paths"},
    "set_variables": {"assignments"},
    "jira_add_comment": {"connection_code", "issue_path", "comment", "comment_path"},
}


class GraphError(ValueError):
    pass


def canonical(value):
    def encode(item):
        if isinstance(item, datetime):
            return (item.replace(tzinfo=timezone.utc) if item.tzinfo is None else item.astimezone(timezone.utc)).isoformat()
        raise TypeError(f"Unsupported canonical value: {type(item).__name__}")
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
        default=encode,
    ).encode()


def checksum(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def value_at(value, path):
    if not isinstance(path, str) or len(path) > 512:
        raise GraphError("Invalid field path")
    parts = path.split(".")
    for index, key in enumerate(parts):
        if isinstance(value,list) and key.isdecimal() and int(key)<len(value):
            value=value[int(key)]
            continue
        if not isinstance(value, dict):
            return None
        remaining = ".".join(parts[index:])
        if remaining in value:
            return value[remaining]
        value = value.get(key)
    return value


def decide(context, config):
    actual = value_at(context, config["path"])
    expected = config.get("value")
    op = config["operator"]
    if op == "exists":
        return actual is not None
    if op == "eq":
        return type(actual) is type(expected) and actual == expected
    if op == "ne":
        return not (type(actual) is type(expected) and actual == expected)
    if op == "in":
        return isinstance(expected, list) and any(
            type(actual) is type(v) and actual == v for v in expected
        )
    if op == "contains":
        if isinstance(actual, list):
            return any(
                type(item) is type(expected) and item == expected for item in actual
            )
        return (
            isinstance(actual, str) and isinstance(expected, str) and expected in actual
        )
    if op == "cidr_contains":
        if not isinstance(actual, str) or not isinstance(expected, str):
            return False
        try:
            return ipaddress.ip_address(actual) in ipaddress.ip_network(
                expected, strict=False
            )
        except (ValueError, TypeError):
            return False
    if op in {"gt", "gte", "lt", "lte"}:
        if type(actual) not in (int, float) or type(expected) not in (int, float):
            return False
        return {
            "gt": actual > expected,
            "gte": actual >= expected,
            "lt": actual < expected,
            "lte": actual <= expected,
        }[op]
    raise GraphError("Unsupported decision operator")


def validate_graph_shape(graph, *, editor_draft=False):
    """Bound storage and check canvas data independently of execution rules."""
    if not isinstance(graph, dict) or set(graph) - {
        "format_version",
        "nodes",
        "edges",
        "viewport",
        "input_capabilities",
    }:
        raise GraphError("Unknown graph fields")
    if graph.get("format_version") not in {"1.0", "2.0"}:
        raise GraphError("Unsupported graph format")
    if editor_draft and graph["format_version"] != "2.0":
        raise GraphError("Shared definitions require graph format 2.0")
    capabilities = graph.get("input_capabilities", ["raw"])
    if not isinstance(capabilities, list) or any(
        item not in {"raw", "validation", "normalization", "fingerprint", "correlation"}
        for item in capabilities
    ):
        raise GraphError("Invalid input capabilities")

    def coordinates(value, viewport=False):
        keys = {"x", "y", "zoom"} if viewport else {"x", "y"}
        if (
            not isinstance(value, dict)
            or set(value) != keys
            or any(
                type(v) not in (int, float) or not math.isfinite(v)
                for v in value.values()
            )
        ):
            raise GraphError("Invalid canvas coordinates")
        if viewport and not 0.1 <= value["zoom"] <= 4:
            raise GraphError("Invalid viewport zoom")

    if "viewport" in graph:
        coordinates(graph["viewport"], True)
    if len(canonical(graph)) > 1024 * 1024:
        raise GraphError("Graph exceeds 1 MiB")
    nodes, edges = graph.get("nodes"), graph.get("edges")
    if not isinstance(nodes, list) or len(nodes) > 100 or (not editor_draft and len(nodes) < 2):
        raise GraphError("Expected 2–100 nodes")
    if not isinstance(edges, list) or len(edges) > 300:
        raise GraphError("Expected at most 300 edges")
    by_id = {}
    for node in nodes:
        if not isinstance(node, dict) or set(node) - {
            "id",
            "type",
            "config",
            "position",
            "label",
        }:
            raise GraphError("Unknown node fields")
        nid, kind = node.get("id"), node.get("type")
        if "position" in node:
            coordinates(node["position"])
        if "label" in node and (
            not isinstance(node["label"], str) or len(node["label"]) > 128
        ):
            raise GraphError("Invalid node label")
        if (
            not isinstance(nid, str)
            or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", nid)
            or nid in by_id
        ):
            raise GraphError("Invalid/duplicate node ID")
        if kind not in NODE_TYPES:
            raise GraphError("Unknown node type")
        cfg = node.get("config", {})
        if not isinstance(cfg, dict) or set(cfg) - CONFIG[kind]:
            raise GraphError(f"Invalid configuration for {nid}")
        if editor_draft and "config" not in node:
            raise GraphError("Missing node configuration object")
        by_id[nid] = node
    for edge in edges:
        if not isinstance(edge, dict) or set(edge) - {
            "id", "source", "target", "sourceHandle", "targetHandle",
        }:
            raise GraphError("Invalid edge fields")
        if editor_draft and not all(isinstance(edge.get(k), str) for k in ("id", "source", "target")):
            raise GraphError("Invalid canvas connection")
    return by_id


def validate_graph(graph):
    from copy import deepcopy
    from .triggers import creates, validate_options

    graph = deepcopy(graph)
    by_id = validate_graph_shape(graph)
    nodes, edges = graph["nodes"], graph["edges"]
    modern = graph["format_version"] == "2.0"
    capabilities = graph.get("input_capabilities", ["raw"])
    adjacency, incoming = defaultdict(list), defaultdict(list)
    for nid, node in by_id.items():
        kind, cfg = node["type"], node.get("config", {})
        if kind == "python_tool" and not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", str(cfg.get("python_tool_code", ""))):
            raise GraphError("Published Python tool required")
        if graph.get("format_version") != "2.0" and (kind in MODERN_NODE_TYPES or any(
            str(tool).startswith(("connector:", "agent:", "playbook:", "python:")) for tool in cfg.get("tools", []) or []
        )):
            raise GraphError("Modern nodes and tools require workflow format 2.0")
        if graph.get("format_version") == "2.0" and "debounce_ms" in cfg:
            raise GraphError("Workflow correlation does not delay analysis; remove debounce_ms")
        if kind in {"playbook_call", "agent"} and not re.fullmatch(
            r"[a-z0-9][a-z0-9_-]{0,63}", str(cfg.get("definition_code", ""))
        ):
            raise GraphError("Definition reference required")
        validate_options(kind,cfg)
        if kind == "entry" and cfg.get("input_mode", "envelope") not in {"raw", "envelope"}:
            raise GraphError("Invalid ingestion mode")
        if kind == "entry" and "trigger" in cfg and (
            cfg["trigger"] not in ("rest", "jira", "manual", "schedule") or
            (cfg["trigger"] == "jira" and cfg.get("input_mode") != "raw")
        ):
            raise GraphError("Invalid entry trigger; Jira requires raw input")
        if kind == "entry" and creates(cfg) and cfg.get("input_mode") == "raw" and any(
            not isinstance(cfg.get(key), str) or not cfg[key].strip()
            for key in ("source_system", "alert_type", "timestamp_path")
        ):
            raise GraphError("Raw ingestion needs source, alert type and timestamp path")
        if "input_scope" in cfg and cfg["input_scope"] not in {"alert", "correlated"}:
            raise GraphError("Invalid analysis evidence scope")
        if "group" in cfg and cfg["group"] is not None and not re.fullmatch(
            r"[a-z0-9][a-z0-9_-]{0,63}", str(cfg["group"])
        ):
            raise GraphError("Invalid correlation group")
        if kind in {"tool_call", "webhook"}:
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", str(cfg.get("connector_code", ""))) or not re.fullmatch(
                r"[a-zA-Z0-9_-]{1,64}", str(cfg.get("tool_name", ""))
            ):
                raise GraphError("Registered connector and tool required")
            if not isinstance(cfg.get("arguments", {}), dict) or not isinstance(cfg.get("argument_paths", {}), dict):
                raise GraphError("Invalid tool arguments")
        if kind in {"set_variables", "jira_add_comment", "webhook"}:
            from tierx_workflows.run_context import ContextError, valid_path, validate_assignments
            if kind == "set_variables":
                try:
                    validate_assignments(cfg.get("assignments"))
                except ContextError as exc:
                    raise GraphError(str(exc)) from exc
            if kind == "jira_add_comment":
                if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", str(cfg.get("connection_code", ""))) or not valid_path(cfg.get("issue_path")):
                    raise GraphError("Jira connection and issue field path required")
                if ("comment" in cfg) == ("comment_path" in cfg) or (
                    "comment" in cfg and (not isinstance(cfg["comment"], str) or not cfg["comment"].strip() or len(cfg["comment"].encode()) > 8192)
                ) or ("comment_path" in cfg and not valid_path(cfg["comment_path"])):
                    raise GraphError("Use one nonempty Jira comment literal or field path")
            if kind == "webhook" and "data_paths" in cfg:
                paths = cfg["data_paths"]
                if "input_path" in cfg or not isinstance(paths, dict) or not 1 <= len(paths) <= 64 or not all(valid_path(path) for path in paths.values()):
                    raise GraphError("Use webhook data mappings or a single input path")
        if kind == "playbook_selector":
            mode = cfg.get("mode", "static")
            # Hidden settings are inactive, not publication dependencies.
            if mode == "static":
                cfg.pop("candidates", None)
                cfg.pop("profile_code", None)
                cfg.pop("threshold", None)
                cfg.pop("max_selected", None)
            elif mode == "model_only":
                cfg.pop("mappings", None)
            if mode in {"model", "model_only"} and cfg.get("candidates", []) == []:
                cfg.pop("profile_code", None)
                cfg.pop("threshold", None)
            if not isinstance(cfg.get("mappings", {}), dict) or not isinstance(cfg.get("candidates", []), list) or len(cfg.get("candidates", [])) > 20:
                raise GraphError("Selector requires a mapping object and at most 20 candidates")
            codes = [*cfg.get("candidates", []), *cfg.get("mappings", {}).values(), cfg.get("fallback")]
            if cfg.get("mode", "static") not in {"static", "model", "model_only"} or not codes or any(
                not isinstance(code, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", code) for code in codes
            ) or len(codes) > 101:
                raise GraphError("Selector requires valid candidates and fallback")
            if not isinstance(cfg.get("threshold", 0.7), (float, int)) or isinstance(cfg.get("threshold"), bool) or not 0 <= cfg.get("threshold", 0.7) <= 1:
                raise GraphError("Invalid selector threshold")
            if cfg.get("mode") in {"model", "model_only"} and cfg.get("candidates") and not cfg.get("profile_code"):
                raise GraphError("Model selector requires a profile")
            maximum = cfg.get("max_selected", 1)
            if type(maximum) is not int or not 1 <= maximum <= 4:
                raise GraphError("Router selection limit must be an integer from 1 to 4")
            if maximum > 1 and len(set(cfg.get("candidates", []))) < maximum:
                raise GraphError("Multi-playbook selection needs at least as many distinct candidates as its limit")
        if kind == "persist_analysis" and not isinstance(cfg.get("input_path"), str):
            raise GraphError("Analysis persistence requires an input path")
        for resource in ("profile_code", "action_code", "playbook_id", "schema_id"):
            if resource in cfg and (
                not isinstance(cfg[resource], str)
                or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", cfg[resource])
            ):
                raise GraphError("Invalid resource reference")
        for version in ("version", "schema_version"):
            if version in cfg and (
                not isinstance(cfg[version], (str, int))
                or isinstance(cfg[version], bool)
            ):
                raise GraphError("Invalid resource version")
        if kind == "catch" and not isinstance(cfg.get("replacement", {}), dict):
            raise GraphError("Catch replacement must be an object")
        if kind == "decision" and (
            cfg.get("operator") not in OPERATORS or not isinstance(cfg.get("path"), str)
        ):
            raise GraphError("Invalid decision")
        if kind in {"llm_analysis", "llm_tools"} and not cfg.get("profile_code"):
            raise GraphError("LLM profile required")
        if kind == "enrichment_action" and not cfg.get("action_code"):
            raise GraphError("Action reference required")
        if kind == "llm_tools":
            if not isinstance(cfg.get("tools", []), list):
                raise GraphError("Invalid tool allowlist")
            for tool in cfg.get("tools", []):
                if not isinstance(tool, str) or (
                    tool not in {"knowledge_base", "alert_evidence", "cluster_evidence"}
                    and not re.fullmatch(r"(?:action|agent|playbook|python):[a-z0-9][a-z0-9_-]{0,63}", tool)
                    and not re.fullmatch(r"connector:[a-z0-9][a-z0-9_-]{0,63}:[a-zA-Z0-9_-]{1,64}", tool)
                ):
                    raise GraphError("Unknown tool reference")
            if (
                type(cfg.get("max_rounds", 5)) is not int
                or not 1 <= cfg.get("max_rounds", 5) <= 5
            ):
                raise GraphError("Maximum five model rounds")
            if (
                type(cfg.get("max_calls", 10)) is not int
                or not 1 <= cfg.get("max_calls", 10) <= 10
            ):
                raise GraphError("Maximum ten tool calls")
            if (
                not isinstance(cfg.get("tools", []), list)
                or len(cfg.get("tools", [])) > 10
            ):
                raise GraphError("Invalid tool allowlist")
        if kind == "knowledge_base" and (
            type(cfg.get("top_k", 5)) is not int
            or not 1 <= cfg.get("top_k", 5) <= 20
            or cfg.get("retrieval_mode", "deterministic")
            not in {"deterministic", "hybrid"}
        ):
            raise GraphError("Invalid KB configuration")
        for name in ("field_mapping",):
            if name in cfg and (
                not isinstance(cfg[name], dict)
                or len(cfg[name]) > 128
                or any(
                    not isinstance(k, str) or not isinstance(v, str) or len(v) > 512
                    for k, v in cfg[name].items()
                )
            ):
                raise GraphError("Invalid field mapping")
        for name in ("critical_fields", "fields", "branches", "tools"):
            if name in cfg and (
                not isinstance(cfg[name], list)
                or len(cfg[name]) > 128
                or any(
                    not isinstance(v, str) or not v or len(v) > 512 for v in cfg[name]
                )
            ):
                raise GraphError("Invalid field list")
        if kind == "fork" and any(
            not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", branch)
            for branch in cfg.get("branches", [])
        ):
            raise GraphError("Invalid branch name")
        for name, maximum in (
            ("window_hours", 168),
            ("lookback_hours", 24),
            ("grouping_hours", 24),
        ):
            if name in cfg and (
                type(cfg[name]) is not int or not 1 <= cfg[name] <= maximum
            ):
                raise GraphError("Invalid time window")
        if "debounce_ms" in cfg and (
            not isinstance(cfg["debounce_ms"], dict)
            or set(cfg["debounce_ms"]) - {"critical", "high", "medium", "low"}
            or any(
                type(v) is not int or not 0 <= v <= 3600000
                for v in cfg["debounce_ms"].values()
            )
        ):
            raise GraphError("Invalid debounce configuration")
        if "output_schema" in cfg:
            from jsonschema import Draft202012Validator

            try:
                Draft202012Validator.check_schema(cfg["output_schema"])
            except Exception as exc:
                raise GraphError("Invalid output schema") from exc

            def check_refs(value):
                if isinstance(value, dict):
                    if set(value) & {
                        "$ref",
                        "$dynamicRef",
                        "pattern",
                        "patternProperties",
                    }:
                        raise GraphError(
                            "Schema references and regular expressions are not supported"
                        )
                    for name in ("properties", "$defs", "dependentSchemas"):
                        for child in value.get(name, {}).values():
                            check_refs(child)
                    for name in (
                        "items",
                        "additionalProperties",
                        "not",
                        "if",
                        "then",
                        "else",
                        "contains",
                    ):
                        check_refs(value.get(name))
                    for name in ("allOf", "anyOf", "oneOf", "prefixItems"):
                        for child in value.get(name, []):
                            check_refs(child)

            check_refs(cfg["output_schema"])
    entries = [n["id"] for n in nodes if n["type"] == "entry"]
    if len(entries) != 1:
        raise GraphError("Exactly one entry required")
    connections = set()
    tool_only = set()
    execution_targets = {edge.get("target") for edge in edges if isinstance(edge, dict) and edge.get("sourceHandle") != "tool"}
    for edge in edges:
        src, dst, port = (
            edge.get("source"),
            edge.get("target"),
            edge.get("sourceHandle", "success"),
        )
        if src not in by_id or dst not in by_id or dst == entries[0]:
            raise GraphError("Invalid edge endpoint")
        if port == "tool":
            if by_id[src]["type"] not in {"tool_call", "python_tool"} or by_id[dst]["type"] != "llm_tools":
                raise GraphError("Capability edges connect tools to a tool-calling agent")
            reference = (f"python:{by_id[src]['config']['python_tool_code']}" if by_id[src]["type"] == "python_tool"
                else f"connector:{by_id[src]['config']['connector_code']}:{by_id[src]['config']['tool_name']}")
            if reference not in by_id[dst].get("config", {}).get("tools", []):
                raise GraphError("Capability edge must match the explicit agent allowlist")
            if src not in execution_targets:
                tool_only.add(src)
            continue
        ports = PORTS.get(by_id[src]["type"], {"success", "error"})
        if ports is not None and port not in ports:
            raise GraphError("Invalid output port")
        if (src, port) in connections:
            raise GraphError("Use an explicit fork for parallel execution")
        connections.add((src, port))
        adjacency[src].append(dst)
        incoming[dst].append(src)
    degree = {nid: len(incoming[nid]) for nid in by_id}
    queue, order = deque(nid for nid, d in degree.items() if d == 0), []
    while queue:
        nid = queue.popleft()
        order.append(nid)
        for dst in adjacency[nid]:
            degree[dst] -= 1
            if not degree[dst]:
                queue.append(dst)
    if len(order) != len(nodes):
        raise GraphError("Cycles are not supported")
    reachable = set()

    def walk(nid):
        if nid in reachable:
            return
        reachable.add(nid)
        for dst in adjacency[nid]:
            walk(dst)

    walk(entries[0])
    if reachable | tool_only != set(by_id):
        raise GraphError("Unreachable nodes")
    guaranteed = {}
    context_only = modern and not creates(by_id[entries[0]].get("config",{}))
    if sum(n["type"]=="create_alert" for n in nodes)>int(context_only):
        raise GraphError("Create alert requires a context-only entry and may occur once")
    for nid in order:
        predecessors = incoming[nid]
        before = (
            set.intersection(*(guaranteed[p] for p in predecessors))
            if predecessors
            else set(capabilities) if modern else set()
        )
        kind = by_id[nid]["type"]
        if nid in tool_only:
            guaranteed[nid] = set()
            continue
        requirements = {
            "normalization": {"validation"},
            "fingerprint": {"normalization"},
            "playbook": {"normalization"},
            "knowledge_base": {"normalization"},
            "enrichment_action": {"normalization", "fingerprint"},
            "correlation": {"normalization", "fingerprint"},
            "llm_analysis": {"correlation"},
            "llm_tools": {"normalization"},
        }
        if modern:
            requirements = {
                "normalization": {"raw"}, "fingerprint": {"normalization"},
                "playbook": {"normalization"}, "playbook_call": {"normalization"},
                "playbook_selector": {"normalization"}, "agent": {"normalization"},
                "knowledge_base": {"normalization"}, "kb_deterministic": {"normalization"},
                "kb_semantic": {"normalization"}, "enrichment_action": {"normalization"},
                "tool_call": {"normalization"}, "python_tool": {"normalization"}, "correlation": {"normalization"},
                "llm_analysis": {"normalization"}, "llm_tools": {"normalization"},
            }
            if context_only:
                requirements.update({"validation":{"create_alert"},"normalization":{"create_alert"},"persist_analysis":{"create_alert"}})
            for optional in ("python_tool","tool_call","agent","playbook_call"):
                requirements.pop(optional,None)
            if "context_paths" in by_id[nid].get("config",{}):
                requirements.pop(kind,None)
            if kind=="create_alert" and any(e["source"]==nid and e.get("sourceHandle")=="error" for e in edges):
                raise GraphError("Create alert failures must stop the run")
        if not requirements.get(kind, set()) <= before:
            raise GraphError(f"Missing required upstream stage for {nid}")
        if (
            kind == "llm_tools"
            and any(
                name.startswith("action:")
                for name in by_id[nid].get("config", {}).get("tools", [])
            )
            and "fingerprint" not in before and not modern
        ):
            raise GraphError("Action tools require an upstream fingerprint")
        guaranteed[nid] = before | {kind}
    if sum(n["type"] == "correlation" for n in nodes) > 1:
        raise GraphError("Only one correlation node per graph")
    for node in nodes:
        nid, kind, cfg = node["id"], node["type"], node.get("config", {})
        if nid in tool_only:
            continue
        if len(incoming[nid]) > 1 and kind not in {
            "join",
            "catch",
            "dead_letter",
            "complete",
        }:
            raise GraphError("Multiple inputs require join/catch/terminal")
        if kind in {"complete", "dead_letter"}:
            continue
        required = {"true", "false"} if kind == "decision" else {"success"}
        if kind == "fork":
            required = set(cfg.get("branches", []))
            join = by_id.get(cfg.get("join_id"), {})
            if (
                not 2 <= len(required) <= 5
                or len(required) != len(cfg.get("branches", []))
                or join.get("type") != "join"
                or join.get("config", {}).get("fork_id") != nid
            ):
                raise GraphError("Fork requires 2–5 unique branches and matching join")
            branch_sets = []
            for port in sorted(required):
                targets = [
                    e["target"]
                    for e in edges
                    if e["source"] == nid and e.get("sourceHandle", "success") == port
                ]
                if len(targets) != 1:
                    raise GraphError("Missing fork branch")
                seen = set()

                def branch_walk(item):
                    if item == cfg["join_id"] or item in seen:
                        return
                    seen.add(item)
                    if not adjacency[item]:
                        raise GraphError("Every fork branch must reach its join")
                    for target in adjacency[item]:
                        branch_walk(target)

                branch_walk(targets[0])
                branch_sets.append(seen)
            for i, left in enumerate(branch_sets):
                if any(by_id[x]["type"]=="create_alert" for x in left):
                    raise GraphError("Create the alert outside parallel branches")
                for right in branch_sets[i + 1 :]:
                    if left & right:
                        raise GraphError("Branches may meet only at their paired join")
                    ltypes = {by_id[x]["type"] for x in left} & MUTATIONS
                    rtypes = {by_id[x]["type"] for x in right} & MUTATIONS
                    if ltypes & rtypes:
                        raise GraphError("Conflicting parallel writes")
        elif kind == "join":
            if (
                by_id.get(cfg.get("fork_id"), {}).get("config", {}).get("join_id")
                != nid
            ):
                raise GraphError("Unpaired join")
        missing = sorted(port for port in required if (nid, port) not in connections)
        if missing:
            label = node.get("label") or kind.replace("_", " ").capitalize()
            issue = f"Connect the {' and '.join(missing)} output of “{label}” to another step or an Output node."
            raise GraphError(issue)
    if not any(n["type"] == "complete" for n in nodes):
        raise GraphError("Add an Output node to finish the workflow.")
    return graph


def default_graph(profile_code="local-analysis"):
    kinds = [
        "entry",
        "validation",
        "normalization",
        "fingerprint",
        "playbook",
        "knowledge_base",
        "correlation",
        "llm_analysis",
        "complete",
    ]
    nodes = [
        {
            "id": kind,
            "type": kind,
            "config": {"profile_code": profile_code} if kind == "llm_analysis" else {},
            "position": {"x": i * 220, "y": 60},
        }
        for i, kind in enumerate(kinds)
    ]
    nodes.append(
        {
            "id": "dlq",
            "type": "dead_letter",
            "config": {},
            "position": {"x": 600, "y": 300},
        }
    )
    edges = [
        {"id": f"e{i}", "source": a, "target": b, "sourceHandle": "success"}
        for i, (a, b) in enumerate(zip(kinds, kinds[1:]))
    ]
    edges += [
        {"id": f"err-{kind}", "source": kind, "target": "dlq", "sourceHandle": "error"}
        for kind in kinds[1:-1]
    ]
    return {"format_version": "1.0", "nodes": nodes, "edges": edges}
