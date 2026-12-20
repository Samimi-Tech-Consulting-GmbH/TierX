import { clearToken, readToken } from "./auth";

export interface FlowNode {
  id: string;
  type: string;
  config: Record<string, unknown>;
  position?: { x: number; y: number };
  label?: string;
}
export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}
export interface FlowGraph {
  format_version: "1.0" | "2.0";
  input_capabilities?: string[];
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport?: { x: number; y: number; zoom: number };
}
export interface FlowDraft {
  flow_id: string;
  name: string;
  graph: FlowGraph;
  draft_version: number;
}
export interface WorkflowJob {
  release_version?: string;
  release_sha?: string;
  node_type?: string;
  label?: string;
  definition_ref?: string;
  input_snapshot?: unknown;
  output_snapshot?: unknown;
  error_input_snapshot?: unknown;
  run_context?: unknown;
  selection?: unknown;
  decisions?: unknown;
  port?: string;
  first_started_at?: string;
  completed_at?: string;
  attempt_count?: number;
  node_elapsed_ms?: number;
  execution_duration_ms?: number;
  job_id: string;
  node_id: string;
  state: string;
  output?: unknown;
  error?: unknown;
  wait_reason?: string;
  duration_ms?: number;
  ancestors?: unknown;
  reclaimed_at?: string;
}
export interface WorkflowRun {
  run_id: string;
  test_run?: boolean;
  trigger_type?: string;
  alert_id?: string | null;
  state: string;
  created_at: string;
  started_at?: string;
  completed_at?: string;
  graph?: FlowGraph;
  nodes?: WorkflowJob[];
  run_context?: { trigger: Record<string, unknown> };
  jira_comment_deliveries?: { job_id: string; state: string; issue: string; comment_id?: string; duration_ms?: number; error?: string }[];
  release_version: string;
  release_sha: string;
  alert?: { cluster_id?: string };
}

const base =
  process.env.NEXT_PUBLIC_TIERX_API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "";
export class WorkflowRequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "WorkflowRequestError";
  }
}
export async function workflowRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  rawText = false,
): Promise<T> {
  const r = await fetch(`${base}/api/v2${path}`, {
    method,
    signal,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${readToken()}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (r.status === 204) return undefined as T;
  if (r.status === 401) {
    clearToken();
    throw new WorkflowRequestError(
      401,
      "Session expired; please sign in again.",
    );
  }
  if (rawText && r.ok) return (await r.text()) as T;
  const data = await r.json();
  if (!r.ok)
    throw new WorkflowRequestError(
      r.status,
      typeof data.detail === "string"
        ? data.detail
        : `Request failed (${r.status})`,
    );
  return data;
}

export function outputPorts(node: FlowNode): string[] {
  if (["complete", "dead_letter"].includes(node.type)) return [];
  if (node.type === "decision") return ["true", "false", "error"];
  if (node.type === "fork")
    return Array.isArray(node.config.branches)
      ? (node.config.branches as string[])
      : [];
  return ["success", "error"];
}
