import type { FlowGraph } from "./workflows";

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function strings(value: unknown) {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

function fields(value: Record<string, unknown>, allowed: string[], path: string) {
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  check(extra === undefined, path + " has an unknown field: " + extra);
}

function coordinates(value: unknown, path: string, viewport = false) {
  check(object(value) && Number.isFinite(value.x) && Number.isFinite(value.y),
    path + " needs numeric x and y coordinates.");
  if (viewport) check(typeof value.zoom === "number" && value.zoom >= 0.1 && value.zoom <= 4,
    "viewport.zoom must be between 0.1 and 4.");
}

// Check values consumed by the canvas and inspector. Execution rules (e.g.
// required upstream steps) belong to the server and never block draft editing.
function validate(value: unknown, types: object): asserts value is FlowGraph {
  check(object(value), "Expected a workflow object.");
  fields(value, ["nodes", "edges", "format_version", "viewport", "input_capabilities"], "Graph");
  check(value.format_version === "2.0", 'Set format_version to "2.0".');
  check(Array.isArray(value.nodes) && value.nodes.length <= 100, "Expected a nodes array with up to 100 steps.");
  check(Array.isArray(value.edges) && value.edges.length <= 300, "Expected an edges array with up to 300 connections.");
  if ("viewport" in value) coordinates(value.viewport, "viewport", true);
  if ("input_capabilities" in value) check(strings(value.input_capabilities), "input_capabilities must be a list of strings.");
  const nodes = new Set<string>(), edges = new Set<string>();
  value.nodes.forEach((node, i) => {
    const path = "nodes[" + i + "]";
    check(object(node), path + " must be an object.");
    fields(node, ["id", "type", "config", "label", "position"], path);
    check(typeof node.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(node.id)
      && !Object.hasOwn(Object.prototype, node.id), path + ".id needs 1–64 letters, numbers, underscores or hyphens and cannot be reserved.");
    check(!nodes.has(node.id), path + ".id duplicates " + node.id + ".");
    nodes.add(node.id);
    check(typeof node.type === "string" && Object.hasOwn(types, node.type), path + ".type is not a known step type.");
    if ("position" in node) coordinates(node.position, path + ".position");
    if ("label" in node) check(typeof node.label === "string" && node.label.length <= 128, path + ".label must be text up to 128 characters.");
    const config = node.config;
    check(object(config), path + ".config must be an object.");
    for (const key of ["branches", "tools", "candidates", "context_paths", "critical_fields", "fields"]) {
      if (key in config) check(strings(config[key]), path + ".config." + key + " must be a list of strings.");
    }
    if ("branches" in config) {
      const branches = config.branches as string[];
      check(branches.every(branch => branch.trim()) && new Set(branches).size === branches.length,
        path + ".config.branches needs unique, non-empty branch names.");
    }
    if ("output_schema" in config) {
      const schema = config.output_schema;
      check(object(schema), path + ".config.output_schema must be an object.");
      if ("required" in schema) check(strings(schema.required), path + ".config.output_schema.required must be a list of strings.");
      if ("properties" in schema) check(object(schema.properties) && Object.values(schema.properties).every(object),
        path + ".config.output_schema.properties must map field names to objects.");
    }
  });
  value.edges.forEach((edge, i) => {
    const path = "edges[" + i + "]";
    check(object(edge), path + " must be an object.");
    fields(edge, ["id", "source", "target", "sourceHandle", "targetHandle"], path);
    check(typeof edge.id === "string" && edge.id.trim() && !edges.has(edge.id), path + ".id must be non-empty and unique.");
    edges.add(edge.id);
    for (const key of ["source", "target"]) {
      const id = edge[key];
      check(typeof id === "string" && nodes.has(id), path + "." + key + " must reference an existing step ID.");
      const handle = key + "Handle";
      if (handle in edge) check(typeof edge[handle] === "string", path + "." + handle + " must be text.");
    }
  });
}

export function parseGraphJson(text: string, types: object) {
  try {
    check(text.length <= 4 * 1024 * 1024, "JSON is too large. Reduce the graph to 1 MiB.");
    const depths = new WeakMap<object, number>();
    const value: unknown = JSON.parse(text, (key, item) => {
      if (item && typeof item === "object") {
        let depth = 1;
        for (const child of Object.values(item)) {
          if (child && typeof child === "object") depth = Math.max(depth, 1 + (depths.get(child) ?? 0));
        }
        check(depth <= 64, "Graph JSON exceeds 64 levels of nesting.");
        depths.set(item, depth);
      }
      check(key !== "toString" && key !== "__proto__", "Reserved JSON key: " + key);
      check(typeof item !== "number" || Number.isFinite(item), "Numbers must be finite.");
      return item;
    });
    validate(value, types);
    check(new TextEncoder().encode(JSON.stringify(value)).length <= 1024 * 1024, "Graph exceeds 1 MiB.");
    return { graph: value, error: null };
  } catch (error) {
    return { graph: null, error: error instanceof Error ? error.message : "Invalid graph JSON." };
  }
}
