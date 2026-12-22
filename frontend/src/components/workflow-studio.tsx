"use client";
import {Launch} from "@/components/workflow-launch";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

import { useTheme } from "next-themes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseGraphJson } from "@/lib/workflow-graph-json";
import Link from "next/link";
import { executionDebugHref } from "@/lib/execution-navigation";
import type { ModelProfileOption } from "@/lib/workflow-model-profiles";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  applyNodeChanges,
  applyEdgeChanges,
  type Node,
  type NodeProps,
  type Edge,
  type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useAuth } from "@/lib/auth";
import { UserRole } from "@/lib/types";
import {
  workflowRequest,
  outputPorts,
  type FlowGraph,
  type FlowNode,
} from "@/lib/workflows";
import {
  NODE_DESIGN,
  NodeGallery,
  NodeFields,
  type AvailableConnector,
  type JiraDirectConnection,
} from "@/components/workflow-node-kit";
import {
  Workflow,
  SlidersHorizontal,
  CodeXml,
  Layers,
  Maximize2,
  Minimize2,
  ChevronRight,
  Plus,
  X,
  Save,
  Upload,
} from "lucide-react";
import { edgesAfterRemoval, edgeTypes, insertStep } from "./workflow-edge";
import { captureWorkflowThumbnail } from "@/components/workflow-thumbnail";
import { EditorChrome } from "@/components/dashboard/editor-chrome";
import { WorkflowIssues, type IssuePanel } from "./workflow-issues";
import {
  ResourceLibrary,
  PublicationTime,
  EditorBack,
  TenantSelection,
  studioButton,
  studioPrimary,
} from "@/components/workflow-library";

import { PackageActions } from "./definition-packages";
type Kind = "workflow" | "playbook" | "agent";
export interface Definition {
  kind: Kind;
  code: string;
  name: string;
  description: string;
  enabled: boolean;
  tenant_ids: string[];
  configuration: Record<string, unknown>;
  draft_version: number;
  draft_issues?: string[];
  unpublished_changes?: boolean;
  active_revision?: number;
  last_published_at?: string | null;
  published_at?: string;
  revision?: number;
  provenance?: { publish_order?: { kind: Kind; code: string }[] };
  thumbnail?: string | null;
}
type StudioNode = Node<
  { definition: FlowNode; state?: string; inspect?: () => void },
  "studio"
>;
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const definitionCode = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
const blank = (kind: Kind): Record<string, unknown> =>
  kind === "agent"
    ? {
        profile_code: "local-analysis",
        prompt:
          "Investigate supplied evidence only. Return supported findings and uncertainty.",
        output_schema: { type: "object" },
        tools: ["alert_evidence"],
        max_rounds: 5,
        max_calls: 10,
        input_scope: "alert",
      }
    : {
        format_version: "2.0",
        input_capabilities: [kind === "workflow" ? "raw" : "normalization"],
        nodes: [
          { id: "entry", type: "entry", config: kind === "workflow" ? { trigger: "rest" } : {}, position: { x: 0, y: 80 } },
          {
            id: "done",
            type: "complete",
            config: {},
            position: { x: 500, y: 80 },
          },
        ],
        edges: [{ id: "start", source: "entry", target: "done" }],
      };

function Tile({ data, selected }: NodeProps<StudioNode>) {
  const definition = data.definition;
  const ports = [
    ...outputPorts(definition),
    ...(["tool_call", "python_tool"].includes(definition.type) ? ["tool"] : []),
  ];
  const subflow = ["agent", "playbook_call", "playbook_selector"].includes(
    definition.type,
  );
  const design = NODE_DESIGN[definition.type];
  const Icon = design?.icon || Workflow;
  return (
    <div
      className={`w-60 rounded-xl border bg-card text-card-foreground shadow-lg transition-shadow ${selected ? "border-primary ring-2 ring-primary/25" : "border-border"}`}
    >
      {definition.type !== "entry" && (
        <Handle type="target" position={Position.Left} />
      )}
      {definition.type === "llm_tools" && (
        <Handle id="tools" type="target" position={Position.Bottom} />
      )}
      <div className="flex items-center gap-3 p-3.5">
        <span
          className="rounded-lg p-2"
          style={{
            color: design?.color,
            background: `color-mix(in srgb, ${design?.color ?? "var(--muted-foreground)"} 13%, transparent)`,
          }}
        >
          <Icon size={20} />
        </span>
        <div className="min-w-0">
          <strong className="block text-sm">
            {definition.label || design?.title || definition.id}
          </strong>
          <span className="text-[10px] text-muted-foreground">
            {design?.title || definition.type}
          </span>
        </div>
        {subflow && <Layers size={15} className="ml-auto text-on-context-container" />}
      </div>
      <div className="border-t border-border/50 px-3.5 py-2 text-xs text-muted-foreground">
        {typeof definition.config.definition_code === "string"
          ? `↳ ${definition.config.definition_code}`
          : definition.type === "playbook_selector"
            ? Number(definition.config.max_selected ?? 1) > 1
              ? `Select up to ${definition.config.max_selected} · fallback: ${definition.config.fallback || "not configured"}`
              : `Fallback: ${definition.config.fallback || "not configured"}`
            : definition.type === "entry" && definition.config.trigger
              ? String(definition.config.trigger).toUpperCase()+" trigger"
              : design?.description || definition.id}
      </div>
      {data.state && (
        <p role="status" className="px-3.5 pb-2 text-xs font-semibold">
          {data.state}
        </p>
      )}
      {ports.map((port, i) => (
        <Handle
          key={port}
          id={port}
          type="source"
          position={Position.Right}
          style={{
            top: `${((i + 1) * 100) / (ports.length + 1)}%`,
            background:
              port === "error"
                ? "var(--tx-danger)"
                : port === "tool"
                  ? "var(--tx-context)"
                  : "var(--tx-brand)",
          }}
          title={port}
        />
      ))}
      <p className="flex justify-end gap-2 border-t border-border/50 px-3 py-1.5 text-[10px] text-muted-foreground">
        {data.inspect && (
          <button
            className="nodrag nopan mr-auto text-primary underline focus-visible:outline-2 focus-visible:outline-primary"
            aria-label={`Inspect step ${definition.label || definition.id}`}
            onClick={(event) => {
              event.stopPropagation();
              data.inspect?.();
            }}
          >
            Inspect
          </button>
        )}
        {ports.join(" · ")}
      </p>
    </div>
  );
}
const nodeTypes = { studio: Tile };

export function subflowReferences(
  node: FlowNode,
): { kind: Kind; code: string; role: string }[] {
  const cfg = node.config,
    result: { kind: Kind; code: string; role: string }[] = [];
  if (
    ["agent", "playbook_call"].includes(node.type) &&
    typeof cfg.definition_code === "string"
  )
    result.push({
      kind: node.type === "agent" ? "agent" : "playbook",
      code: cfg.definition_code,
      role: "Direct call",
    });
  if (node.type === "playbook_selector") {
    if (typeof cfg.fallback === "string")
      result.push({ kind: "playbook", code: cfg.fallback, role: "Fallback" });
    for (const [type, code] of Object.entries(
      cfg.mode === "model_only"
        ? {}
        : ((cfg.mappings || {}) as Record<string, string>),
    ))
      result.push({ kind: "playbook", code, role: `Static: ${type}` });
    for (const code of (["model", "model_only"].includes(String(cfg.mode))
      ? cfg.candidates || []
      : []) as string[])
      result.push({ kind: "playbook", code, role: "Model candidate" });
  }
  for (const tool of (cfg.tools || []) as string[]) {
    const [kind, code] = tool.split(":");
    if ((kind === "agent" || kind === "playbook") && code)
      result.push({ kind, code, role: "Agent capability" });
  }
  return result;
}

export function SubflowPanel({
  node,
  definitions,
  onOpen,
}: {
  node: FlowNode;
  definitions: Definition[];
  onOpen: (row: Definition) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const refs = subflowReferences(node);
  if (!refs.length) return null;
  const unique = [...new Set(refs.map((ref) => `${ref.kind}:${ref.code}`))];
  return (
    <section
      aria-label="Nested playbooks and agents"
      className="space-y-3 rounded-xl border border-context/40 bg-context-container p-4"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <Layers size={18} />
        Nested playbooks & agents
      </h3>
      <p className="text-xs text-muted-foreground">
        Reusable subflows execute inside this node. Previews show current
        definitions; each execution pins its published dependency revisions.
      </p>
      {unique.map((identity) => {
        const roles = refs.filter(
            (ref) => `${ref.kind}:${ref.code}` === identity,
          ),
          ref = roles[0],
          target = definitions.find(
            (row) => row.kind === ref.kind && row.code === ref.code,
          );
        const graph = target?.configuration.nodes
          ? (target.configuration as unknown as FlowGraph)
          : null;
        return (
          <div key={identity} className="rounded-lg border bg-card p-3">
            <div className="flex flex-wrap items-center gap-3">
              <Layers className="text-on-context-container" size={18} />
              <div className="flex-1">
                <strong>{target?.name || ref.code}</strong>
                <p className="text-xs text-muted-foreground">
                  {roles.map((row) => row.role).join(" · ")} ·{" "}
                  {target?.active_revision
                    ? `published r${target.active_revision}`
                    : "not published"}
                </p>
              </div>
              {target ? (
                <>
                  <button
                    className="rounded border px-3 py-2 text-xs"
                    onClick={() =>
                      setExpanded(expanded === identity ? null : identity)
                    }
                  >
                    {expanded === identity ? "Collapse" : "Preview subflow"}
                  </button>
                  <button
                    className="flex items-center gap-1 rounded bg-context-container px-3 py-2 text-xs"
                    onClick={() => onOpen(target)}
                  >
                    Open {ref.kind}
                    <ChevronRight size={14} />
                  </button>
                </>
              ) : (
                <p role="alert">Referenced definition unavailable</p>
              )}
            </div>
            {expanded === identity && target && (
              <div className="mt-3 border-t pt-3">
                {graph ? (
                  <WorkflowCanvas graph={graph} />
                ) : (
                  <div className="space-y-2 text-sm">
                    <p>
                      Bounded agent · profile{" "}
                      {String(
                        target.configuration.profile_code || "not configured",
                      )}
                    </p>
                    <p>
                      Tools:{" "}
                      {((target.configuration.tools || []) as string[]).join(
                        ", ",
                      ) || "none"}
                    </p>
                    <p className="whitespace-pre-wrap">
                      {String(target.configuration.prompt || "")}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}


export function WorkflowCanvas({
  graph,
  onChange,
  onSelect,
  selectedId,
  onInsert,
  onSelectEdge,
  fill = false,
  paletteOpen = false,
  states = {},
}: {
  graph: FlowGraph;
  onChange?: (value: FlowGraph) => void;
  onSelect?: (node: FlowNode) => void;
  selectedId?: string | null;
  onInsert?: (id: string) => void;
  onSelectEdge?: () => void;
  fill?: boolean;
  paletteOpen?: boolean;
  states?: Record<string, string>;
}) {
  const { resolvedTheme } = useTheme();
  const [activeEdge, setActiveEdge] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  // React Flow hides unmeasured nodes and drops their handle bounds. Carry
  // measurements across controlled position updates, never into draft JSON.
  const [sizes, setSizes] = useState(() => new Map<string, StudioNode["measured"]>());
  const nodes: StudioNode[] = graph.nodes.map((definition, i) => ({
    id: definition.id,
    type: "studio",
    measured: sizes.get(definition.id),
    data: {
      definition,
      state: states[definition.id],
      ...(onSelect ? { inspect: () => onSelect(definition) } : {}),
    },
    selected: definition.id === selectedId,
    position: definition.position || { x: i * 300, y: 60 },
  }));
  const edges: Edge[] = graph.edges.map((edge) => ({
    ...edge,
    ...(onChange ? {
      type: "editable",
      selected: !selectedId && activeEdge === edge.id,
      data: {
        show: graph.edges.length === 1 || hoverEdge === edge.id,
        insert: onInsert && edge.sourceHandle !== "tool" && edge.targetHandle !== "tools"
          ? () => { setActiveEdge(null); onInsert(edge.id); } : undefined,
        remove: () => {
          setActiveEdge(null);
          onChange({...graph, edges: graph.edges.filter(e => e.id !== edge.id)});
        },
      },
    } : {}),
    style:
      edge.sourceHandle === "tool"
        ? { strokeDasharray: "5 4", stroke: "var(--tx-context)" }
        : undefined,
  }));
  function connect(value: Connection) {
    if (!onChange || !value.source || !value.target) return;
    onChange({
      ...graph,
      edges: [
        ...graph.edges,
        {
          id: crypto.randomUUID(),
          source: value.source,
          target: value.target,
          sourceHandle: value.sourceHandle || "success",
          ...(value.targetHandle ? { targetHandle: value.targetHandle } : {}),
        },
      ],
    });
  }
  return (
    <div
      className={`${fill ? "h-full min-h-0" : "h-[550px]"} min-w-0 overflow-hidden rounded-xl border bg-muted/20`}
      aria-label="Workflow canvas"
    >
      <ReactFlow
        colorMode={resolvedTheme === "dark" ? "dark" : "light"}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        deleteKeyCode={onChange ? ["Backspace", "Delete"] : null}
        onEdgeMouseEnter={(_, edge) => setHoverEdge(edge.id)}
        onEdgeMouseLeave={() => setHoverEdge(null)}
        onPaneClick={() => setActiveEdge(null)}
        onEdgeClick={onChange ? (_, edge) => {
          onSelectEdge?.();
          setActiveEdge(edge.id);
        } : undefined}
        fitView
        nodesDraggable={Boolean(onChange)}
        nodesConnectable={Boolean(onChange)}
        edgesReconnectable={Boolean(onChange)}
        onConnect={connect}
        onNodeClick={(_, selected) => { setActiveEdge(null); onSelect?.(selected.data.definition); }}
        onNodesChange={(changes) => {
          if (changes.some(change => change.type === "dimensions" || change.type === "remove")) {
            setSizes(previous => {
              const next = new Map(previous);
              for (const change of changes) {
                if (change.type === "dimensions" && change.dimensions) next.set(change.id, change.dimensions);
                if (change.type === "remove") next.delete(change.id);
              }
              return next;
            });
          }
          if (!onChange) return;
          const edits = changes.filter(
            (change) => change.type === "position" || change.type === "remove",
          );
          if (!edits.length) return;
          const next = applyNodeChanges(edits, nodes);
          const ids = new Set(next.map((n) => n.id));
          onChange({
            ...graph,
            nodes: next.map((n) => ({
              ...n.data.definition,
              position: n.position,
            })),
            edges: edits.some(edit => edit.type === "remove")
              ? edgesAfterRemoval(graph, ids)
              : graph.edges,
          });
        }}
        onEdgesChange={(changes) => {
          if (!onChange) return;
          for (const change of changes) {
            if (change.type === "select" && change.selected) {
              setActiveEdge(change.id);
              onSelectEdge?.();
            } else if (change.type === "remove" || change.type === "select") {
              setActiveEdge(current => current === change.id ? null : current);
            }
          }
          const edits = changes.filter((change) => change.type !== "select");
          if (!edits.length) return;
          onChange?.({
            ...graph,
            edges: applyEdgeChanges(edits, edges).map((edge) => ({
              id: edge.id,
              source: edge.source,
              target: edge.target,
              ...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
              ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
            })),
          });
        }}
      >
        <Background />
        <Controls
          position={paletteOpen ? "bottom-right" : "bottom-left"}
          className="!border-border !shadow-lg [&>button]:!border-border [&>button]:!bg-card [&>button]:!text-foreground [&_svg]:!fill-current"
        />
      </ReactFlow>
    </div>
  );
}

export function isFlowGraph(value: unknown): value is FlowGraph {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const graph = value as Partial<FlowGraph>;
  return (
    Array.isArray(graph.nodes) &&
    Array.isArray(graph.edges) &&
    graph.nodes.every(
      (n) =>
        n &&
        typeof n.id === "string" &&
        typeof n.type === "string" &&
        n.config &&
        typeof n.config === "object" &&
        !Array.isArray(n.config),
    ) &&
    graph.edges.every(
      (e) =>
        e &&
        typeof e.id === "string" &&
        typeof e.source === "string" &&
        typeof e.target === "string",
    )
  );
}
// Existing saved drafts and live validation both return the internal step ID.
export function describeDraftIssue(issue: string, graph: FlowGraph | null) {
  const match = /^Missing required upstream stage for (.+)$/.exec(issue);
  if (!match || !graph) return issue;
  const step = graph.nodes.find(n => n.id === match[1]);
  if (!step) return "A step is missing required input. Check the connections before testing again.";
  const name = step.label?.trim() || NODE_DESIGN[step.type]?.title || "This step";
  if (graph.format_version !== "2.0") return `Check the steps before “${name}”. A required input is missing.`;
  if (["validation", "normalization", "persist_analysis"].includes(step.type)) {
    return `“${name}” needs an alert. Add Create alert before it or set the entry’s Run mode to Create alert.`;
  }
  const input = graph.edges.filter(edge => edge.target === step.id && edge.sourceHandle !== "tool");
  const source = input.length === 1 && graph.nodes.find(n => n.id === input[0].source);
  const from = source && (source.label?.trim() || NODE_DESIGN[source.type]?.title);
  const reason = step.type === "fingerprint"
    ? `“${name}” needs normalized fields to identify repeated alerts.`
    : `“${name}” needs normalized alert fields.`;
  return reason + (from && source && source.type !== "normalization"
    ? ` Click + on the line from “${from}” to “${name}” and choose Normalize.`
    : ` Add Normalize on every path leading to “${name}”.`);
}

const libraryCopy = {
  workflow: {
    title: "Workflows",
    description:
      "Choose how alerts enter TierX, which investigations run, and where results go.",
  },
  playbook: {
    title: "Playbooks",
    description:
      "Reusable investigation flows you can call from workflows or agents.",
  },
  agent: {
    title: "Agents",
    description:
      "Specialist investigators with a model, instructions, approved tools, and clear limits.",
  },
};
type StudioTab = "editor" | "code" | "settings" | "entry" | "history" | "versions";

function upstreamFieldPaths(graph: FlowGraph, nodeId: string): string[] {
  const upstream = new Set<string>();
  const pending = [nodeId];
  while (pending.length) {
    const target = pending.pop();
    for (const edge of graph.edges) {
      if (edge.target !== target || edge.sourceHandle === "tool" ||
          edge.source === nodeId || upstream.has(edge.source)) continue;
      upstream.add(edge.source);
      pending.push(edge.source);
    }
  }
  return graph.nodes.filter((step) => upstream.has(step.id)).flatMap((step) => [
    `nodes.${step.id}.output`, `nodes.${step.id}.output.result`,
    ...Object.keys((step.config.assignments ?? {}) as object).map((name) => `vars.${name}`),
    ...Object.keys((step.config.field_mapping ?? {}) as object).map((name) => `alert.normalized_payload.${name}`),
  ]);
}
type RunRow = {
  run_id: string;
  alert_id: string;
  state: string;
  created_at: string;
  definition_ref?: string;
};

function HistoryList<T>({ path, label, children }: {
  path: string;
  label: string;
  children: (items: T[]) => React.ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ items: T[] } | { error: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    workflowRequest<{ items: T[] }>(path, "GET", undefined, signal)
      .then(({ items }) => { if (!signal.aborted) setResult({ items }); })
      .catch(error => {
        if (!signal.aborted) setResult({ error: error instanceof Error ? error.message : "Request failed" });
      });
    return () => controller.abort();
  }, [path, attempt]);
  return (
    <>
      <button className={studioButton} disabled={!result}
        onClick={() => { setResult(null); setAttempt(value => value + 1); }}>
        {!result ? "Loading " : "error" in result ? "Retry " : "Refresh "}{label}
      </button>
      {result && ("error" in result
        ? <p role="alert" className="text-sm text-destructive">{result.error}</p>
        : children(result.items))}
    </>
  );
}

export function WorkflowStudio({
  initialKind = "workflow",
}: {
  initialKind?: Kind;
}) {
  const { user } = useAuth();
  const editorRoot = useRef<HTMLElement>(null);
  const [creating, setCreating] = useState<Definition | null>(null);
  const [saveError, setSaveError] = useState("");
  const [pendingTab, setPendingTab] = useState<StudioTab | null>(null);
  const [savedNotice, setSavedNotice] = useState<{ row: Definition; text: string } | null>(null);
  const [items, setItems] = useState<Definition[]>([]),
    [catalog, setCatalog] = useState<string[]>([]),
    [templates, setTemplates] = useState<Definition[]>([]);
  const [draft, setDraft] = useState<Definition | null>(null),
    [selected, setSelected] = useState<string | null>(null);
  const [agentJson, setAgentJson] = useState("{}"),
    [graphText, setGraphText] = useState<string | null>(null),
    [code, setCode] = useState<{text: string; error: string} | null>(null),
    [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [wide, setWide] = useState(false);
  const [panel, setPanel] = useState<IssuePanel>(null);
  const [actionError, setActionError] = useState("");
  const [palette, setPalette] = useState<boolean | string>(false),
    [showTemplates, setShowTemplates] = useState(false),
    [tab, setTab] = useState<StudioTab>("editor");
  const [profiles, setProfiles] = useState<ModelProfileOption[]>([]),
    [connectors, setConnectors] = useState<AvailableConnector[]>([]);
  const [pythonTools, setPythonTools] = useState<
    { code: string; name: string }[]
  >([]);
  const [jiraDirect, setJiraDirect] = useState<JiraDirectConnection[]>([]);
  const [readOnly, setReadOnly] = useState(false),
    [breadcrumbs, setBreadcrumbs] = useState<Definition[]>([]);
  const [entryTenant, setEntryTenant] = useState(""),
    [jiraConnections, setJiraConnections] = useState("");
  const [credential, setCredential] = useState<{
    token: string;
    path: string;
    jira_path: string;
  } | null>(null);
  const [runTenant, setRunTenant] = useState("");
  useEffect(() => {
    if (!wide) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    editorRoot.current
      ?.querySelector<HTMLButtonElement>("[data-collapse-canvas]")
      ?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [wide]);
  const load = useCallback(async () => {
    const result = await workflowRequest<{
      items: Definition[];
      node_types: string[];
      templates: Definition[];
    }>("/admin/workflow-definitions");
    setItems(result.items);
    setCatalog(
      result.node_types.filter(
        (type) =>
          !["playbook", "knowledge_base", "enrichment_action"].includes(type),
      ),
    );
    setTemplates(result.templates || []);
    return result.items;
  }, []);
  useEffect(() => {
    if (user?.role !== UserRole.PLATFORM_ADMIN) return;
    load()
      .catch((e) => setMessage(e.message))
      .finally(() => setLoading(false));
  }, [user?.role, load]);
  useEffect(() => {
    if (user?.role !== UserRole.PLATFORM_ADMIN) return;
    let active = true;
    workflowRequest<{ items: JiraDirectConnection[] }>("/admin/jira-direct-connections")
      .then(({ items }) => { if (active) setJiraDirect(items); })
      .catch(() => { if (active) setJiraDirect([]); });
    Promise.all([
      workflowRequest<{ items: typeof profiles }>("/admin/llm-profiles"),
      workflowRequest<{ items: AvailableConnector[] }>("/admin/connectors"),
      workflowRequest<{
        items: {
          code: string;
          name: string;
          enabled: boolean;
          active_revision?: number;
        }[];
      }>("/admin/python-tools"),
    ])
      .then(([p, c, python]) => {
        if (active) {
          setProfiles(p.items);
          setConnectors(c.items);
          setPythonTools(
            python.items.filter((tool) => tool.enabled && tool.active_revision),
          );
        }
      })
      .catch(() => {
        if (active)
          setMessage(
            "Model/tool catalogues unavailable. Existing settings are preserved.",
          );
      });
    return () => {
      active = false;
    };
  }, [user?.role]);
  const saved = items.find(
    (row) => row.kind === draft?.kind && row.code === draft?.code,
  );
  function comparable(
    row: Definition,
    configuration: unknown = row.configuration,
  ) {
    return JSON.stringify({
      code: row.code,
      name: row.name,
      description: row.description || "",
      enabled: row.enabled,
      tenant_ids: row.tenant_ids,
      configuration,
    }, (_, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  }
  let configuration = draft?.configuration,
    invalidAgent = false;
  if (draft?.kind === "agent") {
    try {
      configuration = JSON.parse(agentJson);
      if (
        !configuration ||
        typeof configuration !== "object" ||
        Array.isArray(configuration)
      )
        throw new Error("Agent configuration must be an object");
    } catch {
      invalidAgent = true;
    }
  }
  const parsed = useMemo(() => tab === "code"
    ? parseGraphJson(graphText ?? pretty(draft?.configuration), NODE_DESIGN)
    : null, [tab, graphText, draft?.configuration]);
  if (parsed?.graph) configuration = parsed.graph as unknown as Record<string, unknown>;
  const invalidStep = !!code?.error;
  const unsaved = Boolean(
    draft &&
    !readOnly &&
    (invalidStep || (graphText !== null && !!parsed?.error) || !saved ||
      invalidAgent ||
      comparable(draft, configuration) !== comparable(saved)),
  );
  useEffect(() => {
    if (!unsaved) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [unsaved]);
  const notice = draft && (message || (!unsaved && savedNotice?.row === draft && savedNotice.text));
  const clearNotice = useCallback(() => {
    setMessage("");
    setSavedNotice(null);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(clearNotice, 5000);
    return () => window.clearTimeout(timer);
  }, [notice, clearNotice]);
  function open(row: Definition, nested = false) {
    if (!nested && unsaved && !confirm("Discard unsaved changes?")) return;
    if (nested && draft) {
      if (invalidAgent) {
        setMessage(
          "Fix the agent JSON before opening a subflow. Your changes are preserved.",
        );
        return;
      }
      setBreadcrumbs((old) => [
        ...old,
        { ...structuredClone(draft), configuration: configuration! },
      ]);
    } else setBreadcrumbs([]);
    setPanel(null);
    setActionError("");
    setGraphText(null);
    setDraft(structuredClone(row));
    setSaveError("");
    setSavedNotice(null);
    setAgentJson(pretty(row.configuration));
    setSelected(null);
    setCode(null);
    setCredential(null);
    setReadOnly(false);
    setWide(false);
    setPalette(false);
    setTab("editor");
    setMessage("");
    setEntryTenant(row.tenant_ids[0] || "");
    setRunTenant(row.tenant_ids[0] || "");
  }
  function back() {
    if (
      unsaved &&
      !confirm(saveError ? "Save failed. Leave and lose these changes?" : "Discard unsaved changes and return to the library?")
    )
      return;
    setDraft(null);
    setGraphText(null);
    setTab("editor");
    setCode(null);
    setBreadcrumbs([]);
    setWide(false);
    setCredential(null);
    setMessage("");
  }
  async function action(task: () => Promise<void>) {
    setBusy(true);
    setActionError("");
    setPanel(null);
    setSavedNotice(null);
    setMessage("");
    try {
      await task();
    } catch (e) {
      const error = e instanceof Error ? e.message : "Request failed";
      if (draft) {
        setActionError(error);
        setPanel("open");
      } else setMessage(error);
    } finally {
      setBusy(false);
    }
  }
  async function persist(draft: Definition) {
    const cfg =
      draft.kind === "agent" ? JSON.parse(agentJson) : draft.configuration;
    let thumbnail: string | undefined;
    if (draft.kind !== "agent" && isFlowGraph(cfg)) {
      try {
        thumbnail = captureWorkflowThumbnail(cfg);
      } catch {
        // The workflow is still saveable if the browser cannot render a thumbnail.
      }
    }
    const row = await workflowRequest<Definition>(
      "/admin/workflow-definitions/" +
        draft.kind +
        "/" +
        encodeURIComponent(draft.code),
      "PUT",
      {
        name: draft.name,
        description: draft.description,
        enabled: draft.enabled,
        tenant_ids: draft.tenant_ids,
        configuration: cfg,
        ...(thumbnail ? { thumbnail } : {}),
        expected_version: draft.draft_version,
        ...(draft.kind !== "agent" ? { allow_incomplete: true } : {}),
      },
    );
    if (row.draft_version !== draft.draft_version + 1)
      throw new Error("Draft changed. Reload and review before publishing.");
    if (draft.kind !== "agent" && (row.kind !== draft.kind || comparable(row) !== comparable(draft)))
      throw new Error("The server returned a different draft. Back up your graph before reloading.");
    setItems((rows) => [row, ...rows.filter((r) => r.kind !== row.kind || r.code !== row.code)]);
    return { row, thumbnail };
  }
  async function save(publishing = false) {
    if (!draft) throw new Error("No draft selected");
    if (parsed?.error) throw new Error(parsed.error);
    const { row, thumbnail } = await persist(parsed ? { ...draft, configuration: configuration! } : draft).catch((error) => {
      setSaveError(error instanceof Error ? error.message : "The server did not confirm the save.");
      throw error;
    });
    setSaveError("");
    setGraphText(null);
    setDraft(row);
    setAgentJson(pretty(row.configuration));
    if (row.draft_issues?.length) {
      if (publishing || row.draft_issues.some(issue => !draft.draft_issues?.includes(issue)))
        setPanel("preview");
      else setSavedNotice({row, text: "Draft saved. Existing warnings remain."});
    } else
      setSavedNotice({ row, text: "Draft saved. Publish to use your changes in new runs." +
        (draft.kind !== "agent" && !thumbnail ? " Preview unavailable." : "") });
    return row;
  }
  function newDefinition(template?: Definition) {
    const kind = initialKind;
    const initial = {
      kind,
      code: template
        ? `${template.code.slice(0, 54)}-${crypto.randomUUID().slice(0, 8)}`
        : "",
      name: template?.name || "",
      description: template?.description || "",
      tenant_ids: [],
      enabled: true,
      configuration: structuredClone(template?.configuration || blank(kind)),
      draft_version: 0,
    };
    if (kind !== "agent") {
      setMessage("");
      setCreating(initial);
      return;
    }
    open(initial);
    setTab("settings");
  }
  if (user?.role !== UserRole.PLATFORM_ADMIN)
    return <p className="p-6">Platform administrator access required.</p>;
  const copy = libraryCopy[initialKind];
  function created(row: Definition, checklist: string[]) {
    open(row);
    if (checklist.length)
      setMessage("Imported. Review tenant access and resource mappings before publishing.");
    void load().catch((e) => setMessage(e.message));
  }
  const field =
    "mt-1 block min-h-10 w-full rounded-lg border bg-background px-3 py-2 text-sm";
  if (!draft)
    return (
      <>
      <ResourceLibrary
        library={initialKind}
        title={copy.title}
        description={copy.description}
        createLabel={"Create " + initialKind}
        importAction={initialKind !== "agent" && <PackageActions items={items} kind={initialKind} onCreated={created}/>}
        onCreate={() => newDefinition()}
        loading={loading}
        error={creating ? "" : message}
        items={items
          .filter((row) => row.kind === initialKind)
          .map((row) => ({
            id: row.code,
            name: row.name,
            description: row.description,
            thumbnail: row.thumbnail,
            metadata:
              (row.kind === "agent"
                ? "Model: " +
                  String(row.configuration.profile_code || "Not selected")
                : (Array.isArray(row.configuration.nodes)
                    ? row.configuration.nodes.length
                    : 0) + " steps") +
              " · " +
              row.tenant_ids.length +
              " authorized tenants" +
              (row.unpublished_changes && row.active_revision ? " · Unpublished changes" : ""),
            status: !row.enabled
              ? "Disabled"
              : row.active_revision
                ? "Published"
                : "Draft",
            version: row.active_revision,
            publishedAt: row.last_published_at,
            onOpen: () => open(row),
            actions: <PackageActions items={items} kind={row.kind} source={row}
              revision={row.active_revision} onOpen={()=>open(row)} onCreated={created}
              onDelete={()=>action(async()=>{
                if (!confirm("Delete "+row.name+"? This can interrupt workflows that reference it.")) return;
                await workflowRequest("/admin/workflow-definitions/"+row.kind+"/"+row.code,"DELETE");
                await load();
              })}/>,
          }))}
      >
        <section className="rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-medium">Start with a template</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Create your own editable copy. Nothing is published
                automatically.
              </p>
            </div>
            <button
              className={studioButton}
              aria-expanded={showTemplates}
              onClick={() => setShowTemplates(!showTemplates)}
            >
              {showTemplates ? "Hide templates" : "Browse templates"}
            </button>
          </div>
          {showTemplates && (
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              {templates
                .filter((t) => t.kind === initialKind)
                .map((t) => (
                  <button
                    className="rounded-lg border p-4 text-left text-sm hover:border-primary"
                    key={t.code}
                    onClick={() => newDefinition(t)}
                  >
                    <strong>{t.name}</strong>
                    <p className="mt-2 text-muted-foreground">
                      {t.description || "Customize this template."}
                    </p>
                  </button>
                ))}
            </div>
          )}
        </section>
      </ResourceLibrary>
      {creating && (
        <Dialog open onOpenChange={(visible) => {
          if (!visible && !busy) { setCreating(null); setMessage(""); }
        }}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto p-6 sm:max-w-lg" showCloseButton={!busy}>
            <DialogTitle>New {creating.kind}</DialogTitle>
            <DialogDescription>Select at least one tenant, then build your steps in the editor. The {creating.kind} starts as a draft.</DialogDescription>
            <form className="space-y-4" onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              action(async () => {
                const { row } = await persist({ ...creating, name: creating.name.trim() });
                setCreating(null);
                open(row);
              });
            }}>
              <fieldset disabled={busy} className="space-y-4">
                <label className="block">Name
                  <input required maxLength={128} className={field} placeholder="Endpoint investigation"
                    value={creating.name} onChange={(e) => {
                      const name = e.target.value;
                      setCreating({ ...creating, name, code: creating.code === definitionCode(creating.name)
                        ? definitionCode(name) : creating.code });
                    }} />
                </label>
                <label className="block">{creating.kind === "playbook" ? "Playbook code" : "Workflow code"}
                  <input required pattern="[a-z0-9][a-z0-9_\-]{0,63}" maxLength={64}
                    title="Start with a lowercase letter or number. Only lowercase letters, numbers, underscores and hyphens are allowed."
                    className={field + " font-mono"} value={creating.code}
                    onChange={(e) => setCreating({ ...creating, code: e.target.value })} />
                  <span className="text-xs text-muted-foreground">
                    {creating.kind === "playbook" ? "Used by workflows to reference this playbook." : "Used in workflow URLs."} Cannot be changed after creation.
                  </span>
                </label>
                <TenantSelection multiple value={creating.tenant_ids}
                  onChange={(tenant_ids) => setCreating({ ...creating, tenant_ids })} />
              </fieldset>
              {message && <p role="alert" className="text-destructive">{message}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className={studioButton} disabled={busy}
                  onClick={() => { setCreating(null); setMessage(""); }}>Cancel</button>
                <button type="submit" className={studioPrimary}
                  disabled={busy || !creating.name.trim() || !creating.code || !creating.tenant_ids.length}>
                  {busy ? "Creating…" : "Create and open editor"}
                </button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      </>
    );
  const graph =
    draft.kind !== "agent" && isFlowGraph(draft.configuration)
      ? draft.configuration
      : null;
  const warnings = !unsaved && !readOnly
    ? [...new Set(draft.draft_issues ?? [])].map(issue => describeDraftIssue(issue, graph)) : [];
  const status = readOnly ? "Read-only"
    : unsaved ? saveError ? "Not saved" : "Unsaved changes"
    : draft.unpublished_changes || warnings.length ? "Unpublished draft"
    : draft.active_revision ? "Published" : "Draft";
  const version = readOnly ? draft.revision : draft.active_revision;
  const errors = [
    actionError !== saveError && actionError,
    parsed?.error, code?.error, invalidAgent && "Fix the agent JSON before saving.",
  ].filter((error): error is string => !!error);
  const node = graph?.nodes.find((n) => n.id === selected);
  const entryTrigger = graph?.nodes.find((n) => n.type === "entry")?.config.trigger;
  const needsSettings = !draft.tenant_ids.length || !draft.enabled || !draft.name.trim() || !draft.code;
  const setGraph = (value: FlowGraph) =>
    setDraft({
      ...draft,
      configuration: value as unknown as Record<string, unknown>,
    });
  const tabs: { key: StudioTab; label: string }[] = [
    { key: "editor", label: draft.kind === "agent" ? "Agent setup" : "Flow Editor" },
    ...(graph ? [{ key: "code" as const, label: "Code Editor" }] : []),
    { key: "settings", label: "Settings" },
    ...(draft.kind === "workflow"
      && entryTrigger!=="manual" && entryTrigger!=="schedule" ? [{ key: "entry" as const, label: "Ingestion" }]
      : []),
    { key: "history", label: "Executions" },
    { key: "versions", label: "Versions" },
  ];
  const destination = tabs.find(t => t.key === pendingTab);
  const publishOrder = !draft.active_revision && !readOnly ? draft.provenance?.publish_order : undefined;
  const checklist = publishOrder?.length ? (
    <section className="mt-3 border-t pt-3">
      <h3 className="font-medium">Publication checklist</h3>
      <p className="text-xs text-muted-foreground">Publish dependencies first, in this order.</p>
      <ol className="mt-2 list-inside list-decimal space-y-1">
        {publishOrder.map(({ kind, code }) => {
          const row = items.find((r) => r.kind === kind && r.code === code);
          return (
            <li key={kind + ":" + code}>
              <button className="break-all text-left text-primary disabled:text-muted-foreground"
                disabled={!row || row === saved || busy || unsaved}
                onClick={() => row && open(row, true)}>{kind}: {code}</button>
              {" · "}{!row ? "Unavailable" : !row.enabled ? "Disabled" :
                row.active_revision ? "Published v" + row.active_revision : "Draft"}
            </li>
          );
        })}
      </ol>
    </section>
  ) : null;
  const switchBlocker = code?.error ? "Fix the step before saving: " + code.error
    : invalidAgent ? "Fix the agent JSON before saving."
    : parsed?.error
    ? "Fix the graph JSON before saving: " + parsed.error
    : !draft.code || !draft.name.trim() ? "Enter a name and code in Settings before saving." : null;
  function requestTab(next: StudioTab) {
    if (next === tab || busy) return;
    if (unsaved) setPendingTab(next);
    else switchTab(next);
  }
  function switchTab(next: StudioTab) {
    if (tab === "code" || next === "code") {
      setSelected(null);
      setCode(null);
      setGraphText(null);
      setPalette(false);
      setWide(false);
      setMessage("");
    }
    setTab(next);
    setCredential(null);
  }
  return (
    <section
      ref={editorRoot}
      inert={busy}
      role={wide ? "dialog" : undefined}
      aria-modal={wide ? true : undefined}
      aria-label={wide ? "Expanded workflow editor" : undefined}
      className={
        wide
          ? "fixed inset-0 z-[60] flex min-h-0 flex-col gap-3 bg-background p-3"
          : "flex h-full min-h-0 flex-col gap-3 p-3"
      }
      onKeyDown={(event) => {
        if (pendingTab) return;
        if (event.key === "Escape") {
          event.stopPropagation();
          if (panel) { setPanel(null); return; }
          if (invalidStep) return;
          if (selected) { setSelected(null); setCode(null); }
          else if (palette) setPalette(false);
          else setWide(false);
        }
        if (wide && event.key === "Tab") {
          const all = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]',
            ),
          ).filter((el) => el.offsetParent !== null);
          const first = all[0],
            last = all.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <EditorChrome local={wide}>
        <div className="w-full space-y-1" inert={busy}>
          <div className="flex flex-wrap items-center gap-3">
            <EditorBack
              onClick={back}
              label={"Back to " + copy.title.toLowerCase()}
            />
            <div className="min-w-60 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-semibold sm:text-lg" title={draft.name}>
                  {draft.name || "New " + draft.kind}
                </h1>
                {version && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums">v{version}</span>}
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {readOnly ? "Published" : "Last published"}: <PublicationTime version={version}
                  at={readOnly ? draft.published_at : draft.last_published_at} />
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={"inline-flex w-36 justify-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs " +
                (status === "Published" ? "bg-success-container text-on-success-container" :
                  saveError && unsaved ? "bg-destructive/10 text-destructive" : "bg-muted")}>
                {status}
              </span>
              <WorkflowIssues panel={panel} setPanel={setPanel} errors={errors} warnings={warnings}
                checklist={checklist}
                saveError={unsaved ? saveError : ""}
                download={graph && <button type="button" className="mt-2 block underline" onClick={() => {
                  const url = URL.createObjectURL(new Blob([graphText ?? pretty(graph)], { type: "application/json" }));
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = draft.code + "-graph.json";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}>Download graph JSON</button>} />
            </div>
            <div className="flex flex-wrap gap-2">
              {!readOnly&&draft.kind==="workflow"&&<Launch key={draft.code} draft={draft} disabled={invalidStep || (!!parsed && unsaved)} describeError={error => describeDraftIssue(error, graph)}/>}
              <button
                className={studioButton}
                disabled={
                  busy || readOnly || !unsaved || invalidStep || invalidAgent || !!parsed?.error || !draft.code || !draft.name
                }
                onClick={() => action(async () => { await save(); })}
              >
                <Save size={15} />
                {busy ? "Working…" : "Save draft"}
              </button>
              <button
                className={studioPrimary}
                disabled={busy || readOnly || invalidStep || invalidAgent || (!!parsed && unsaved)}
                title={
                  unsaved
                    ? "Save changes and publish for new runs"
                    : "Activate an immutable version for new runs"
                }
                onClick={() => {
                  if (warnings.length) {
                    setPanel("open");
                    return;
                  }
                  if (needsSettings) {
                    requestTab("settings");
                    setMessage(!draft.tenant_ids.length ? "Add a tenant before publishing."
                      : !draft.enabled ? "Enable this definition before publishing."
                      : "Enter a name and code before publishing.");
                    return;
                  }
                  if (
                    !confirm(
                      (unsaved ? "Save changes and publish" : "Publish") +
                        " this version for new runs? Existing runs keep their pinned versions.",
                    )
                  )
                    return;
                  action(async () => {
                    const current = unsaved ? await save(true) : draft;
                    if (current.draft_issues?.length) return;
                    setSavedNotice(null);
                    const result = await workflowRequest<{ revision: number }>(
                      "/admin/workflow-definitions/" +
                        draft.kind +
                        "/" +
                        encodeURIComponent(draft.code) +
                        "/publish?expected_version=" + current.draft_version,
                      "POST",
                    ).catch((error) => {
                      throw new Error("Publication failed. " +
                        (error instanceof Error ? error.message : "Check the draft and try again."));
                    });
                    const refreshed = await load();
                    setDraft(refreshed.find((r)=>r.kind===draft.kind && r.code===draft.code)
                      ?? { ...current, active_revision: result.revision });
                    setMessage(
                      "Published v" +
                        result.revision +
                        ". New runs use this version.",
                    );
                  });
                }}
              >
                <Upload size={15} />
                {unsaved ? "Save & publish" : "Publish"}
              </button>
              <PackageActions items={items} kind={draft.kind} source={draft}
                revision={readOnly ? draft.revision : undefined} onCreated={created}
                disabled={busy || unsaved || !!breadcrumbs.length || !draft.draft_version}/>
            </div>
          </div>
          {breadcrumbs.length > 0 && (
            <nav
              aria-label="Subflow breadcrumbs"
              className="flex flex-wrap gap-2 text-sm"
            >
              {breadcrumbs.map((row, index) => (
                <button
                  key={index}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary"
                  onClick={() => {
                    if (
                      unsaved &&
                      !confirm("Discard changes to this child definition?")
                    )
                      return;
                    const parents = breadcrumbs.slice(0, index);
                    setDraft(null);
                    open(row, true);
                    setBreadcrumbs(parents);
                  }}
                >
                  {row.name}
                  <ChevronRight size={14} />
                </button>
              ))}
              <span>{draft.name}</span>
            </nav>
          )}
        </div>
      </EditorChrome>
      {notice && !panel && (
        <p role="status" className="fixed right-4 top-20 z-[70] flex max-w-[min(26rem,90vw)] items-start gap-3 rounded-xl border bg-card p-3 text-sm shadow-lg">
          {notice}
          <button type="button" aria-label="Dismiss notification" onClick={clearNotice}><X size={16} /></button>
        </p>
      )}
      <nav
        aria-label="Definition sections"
        className="flex shrink-0 gap-1 overflow-x-auto border-b"
      >
        {tabs.map((t) => (
          <button
            key={t.key}
            className={
              "whitespace-nowrap border-b-2 px-4 py-3 text-sm " +
              (tab === t.key
                ? "border-primary font-medium text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground")
            }
            aria-current={tab === t.key ? "page" : undefined}
            onClick={() => requestTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {destination && (
        <Dialog open onOpenChange={open => { if (!open && !busy) setPendingTab(null); }}>
          <DialogContent className="z-[90] p-6 sm:max-w-md" showCloseButton={false}>
            <DialogTitle>Save draft before switching?</DialogTitle>
            <DialogDescription className="break-words">
              {switchBlocker ?? `Save your changes to open ${destination.label}. This won’t publish the draft.`}
            </DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              <button className={studioButton} disabled={busy} onClick={() => setPendingTab(null)}>
                Keep editing
              </button>
              {!switchBlocker && (
                <button className={studioPrimary} disabled={busy}
                  onClick={() => action(async () => {
                    try {
                      await save();
                      switchTab(destination.key);
                    } finally {
                      setPendingTab(null);
                    }
                  })}>
                  <Save size={16} /> {busy ? "Saving…" : "Save and switch"}
                </button>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {tab === "settings" && (
        <section className="mx-auto w-full max-w-3xl min-h-0 flex-1 space-y-6 overflow-y-auto pb-6">
          <div className="rounded-xl border bg-card p-5">
            <h2 className="mb-4 text-lg font-semibold">
              About this {draft.kind}
            </h2>
            <div className="space-y-4">
              <label className="block text-sm">
                Name
                <input
                  className={field}
                  value={draft.name}
                  disabled={readOnly}
                  placeholder="A clear, recognizable name"
                  onChange={(e) => {
                    const name = e.target.value;
                    setDraft({
                      ...draft,
                      name,
                      ...(!draft.draft_version &&
                      (!draft.code ||
                        draft.code ===
                          draft.name
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-|-$/g, "")
                            .slice(0, 64))
                        ? {
                            code: name
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, "-")
                              .replace(/^-|-$/g, "")
                              .slice(0, 64),
                          }
                        : {}),
                    });
                  }}
                />
              </label>
              <label className="block text-sm">
                Description
                <textarea
                  className={field + " min-h-24"}
                  value={draft.description}
                  disabled={readOnly}
                  placeholder="When should this be used?"
                  onChange={(e) =>
                    setDraft({ ...draft, description: e.target.value })
                  }
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  disabled={readOnly}
                  onChange={(e) =>
                    setDraft({ ...draft, enabled: e.target.checked })
                  }
                />
                Enabled for authorized tenants
              </label>
              <p className="text-xs text-muted-foreground">
                Disabling takes effect when saved. Publishing controls the
                version used by new runs.
              </p>
            </div>
          </div>
          <TenantSelection
            multiple
            value={draft.tenant_ids}
            onChange={(tenant_ids) => setDraft({ ...draft, tenant_ids })}
            disabled={readOnly}
          />
          <details className="rounded-xl border p-5">
            <summary className="cursor-pointer text-sm font-medium">
              Advanced identifier
            </summary>
            <label className="mt-4 block text-sm">
              Code
              <input
                className={field + " font-mono"}
                value={draft.code}
                disabled={readOnly || draft.draft_version > 0}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
              />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">
              Stable internal reference; cannot be changed after the first save.
            </p>
          </details>
          {draft.draft_version > 0 && !readOnly && (
            <details className="rounded-xl border border-destructive/30 p-5">
              <summary className="cursor-pointer text-sm text-destructive">
                Delete {draft.kind}
              </summary>
              <p className="my-3 text-sm text-muted-foreground">
                Blocks new calls. Historical executions remain available.
              </p>
              <button
                className={studioButton + " text-destructive"}
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Delete this definition? Historical executions remain.",
                    )
                  )
                    action(async () => {
                      await workflowRequest(
                        "/admin/workflow-definitions/" +
                          draft.kind +
                          "/" +
                          draft.code,
                        "DELETE",
                      );
                      setDraft(null);
                      await load();
                    });
                }}
              >
                Confirm deletion
              </button>
            </details>
          )}
        </section>
      )}
      {tab === "editor" && graph && (
        <section className="relative min-h-0 flex-1 overflow-hidden">
            {!readOnly && !palette && (
              <button
                className={`${studioButton} absolute left-3 top-3 z-10 shadow-md`}
                disabled={invalidStep}
                onClick={() => setPalette(true)}
              >
                <Plus size={16} /> Add step
              </button>
            )}
            <button
              data-collapse-canvas={wide ? true : undefined}
              className={`${studioButton} absolute right-3 top-3 z-10 size-10 shadow-md`}
              aria-label={wide ? "Close expanded canvas" : "Expand canvas"}
              title={wide ? "Close expanded canvas" : "Expand canvas"}
              onClick={() => {
                setPalette(false);
                setWide(!wide);
              }}
            >
              {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            {palette && !readOnly && !invalidStep && (
                <NodeGallery
                  onClose={() => setPalette(false)}
                  inserting={typeof palette === "string"}
                  catalog={catalog.filter((type) =>
                    (type !== "jira_add_comment" || draft.kind === "workflow") &&
                    (typeof palette !== "string" || !["entry","complete","dead_letter","fork","join"].includes(type)))}
                  hasEntry={graph.nodes.some((n) => n.type === "entry")}
                  onAdd={(type) => {
                    const id = type + "-" + crypto.randomUUID().slice(0, 8);
                    if (typeof palette === "string") {
                      const next = insertStep(graph, palette, {id, type, config:{}});
                      if (next === graph) {
                        setPalette(false);
                        setMessage("Connection changed. Select a line and try again.");
                        return;
                      }
                      setGraph(next);
                    } else setGraph({
                      ...graph,
                      nodes: [
                        ...graph.nodes,
                        {
                          id,
                          type,
                          config: {},
                          position: { x: graph.nodes.length * 100, y: 200 },
                        },
                      ],
                    });
                    setSelected(id);
                    setCode(null);
                    setPalette(false);
                  }}
                />
            )}
            <div className="absolute inset-0" inert={invalidStep}>
              <WorkflowCanvas
                fill
                paletteOpen={!!palette}
                graph={graph}
                selectedId={selected}
                onSelectEdge={() => { setCode(null); setSelected(null); setPalette(false); }}
                onInsert={(id) => { setCode(null); setSelected(null); setPalette(id); }}
                onChange={readOnly || invalidStep ? undefined : setGraph}
                onSelect={(n) => {
                  setSelected(n.id);
                  setCode(null);
                  setPalette(false);
                }}
              />
            </div>
            {node && (
              <aside
                aria-label="Step settings"
                className="absolute bottom-3 right-3 top-16 z-20 space-y-4 overflow-auto rounded-xl border bg-card p-4 shadow-2xl"
                style={{ width: "min(380px, calc(100% - 24px))" }}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted-foreground">
                      Step settings
                    </p>
                    <h2 className="mt-1 font-semibold">
                      {node.label || NODE_DESIGN[node.type]?.title || node.id}
                    </h2>
                  </div>
                  <button
                    className={studioButton}
                    aria-label="Close step settings"
                    disabled={invalidStep}
                    onClick={() => { setSelected(null); setCode(null); }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <fieldset disabled={readOnly} className="space-y-3">
                  <label className="block text-sm">
                    Step name
                    <input
                      className={field}
                      value={node.label || ""}
                      placeholder={NODE_DESIGN[node.type]?.title || node.type}
                      onChange={(e) =>
                        setGraph({
                          ...graph,
                          nodes: graph.nodes.map((n) =>
                            n.id === node.id
                              ? { ...n, label: e.target.value }
                              : n,
                          ),
                        })
                      }
                    />
                  </label>
                </fieldset>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Configuration</h3>
                  <div role="group" aria-label="Step editor mode" className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
                    {[
                      { label: "Form editor", icon: SlidersHorizontal, json: false },
                      { label: "JSON editor", icon: CodeXml, json: true },
                    ].map(({ label, icon: Icon, json }) => (
                      <button key={label} type="button" title={label} aria-label={label}
                        aria-pressed={json === !!code} disabled={invalidStep && !json}
                        className="grid size-8 place-items-center rounded-md text-muted-foreground hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-50"
                        onClick={() => setCode(json ? code ?? {text:pretty(node.config),error:""} : null)}>
                        <Icon size={16} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
                {code ? (
                  <div className="space-y-2">
                    {!readOnly && <button type="button" disabled={invalidStep}
                      className="block ml-auto text-xs text-primary disabled:opacity-50"
                      onClick={() => setCode({text:pretty(node.config),error:""})}>Format JSON</button>}
                    <textarea aria-label="Node configuration" aria-invalid={invalidStep}
                      className={field + " min-h-72 font-mono text-xs leading-5 aria-invalid:border-destructive"}
                      readOnly={readOnly} spellCheck={false} value={code.text}
                      onChange={event => {
                        const text = event.target.value;
                        let config;
                        try {
                          config = JSON.parse(text);
                          if (!config || typeof config !== "object" || Array.isArray(config)) throw Error();
                        } catch {
                          setCode({text,error:"Enter a valid JSON object to switch modes, save or run."});
                          return;
                        }
                        setCode({text,error:""});
                        setGraph({...graph,nodes:graph.nodes.map(n => n.id === node.id ? {...n,config} : n)});
                      }}
                    />
                    {invalidStep ? (
                      <div role="alert" className="text-sm text-destructive">
                        {code.error}{" "}
                        <button className="underline" type="button"
                          onClick={() => setCode({text:pretty(node.config),error:""})}>Restore last valid JSON</button>
                      </div>
                    ) : !readOnly && <p className="text-xs text-muted-foreground">Changes update the editor. Save draft to keep them.</p>}
                  </div>
                ) : (
                <fieldset disabled={readOnly} key={"fields:" + node.id} className="space-y-3">
                  <NodeFields
                    workflowEntry={draft.kind === "workflow"}
                    node={node}
                    value={node.config}
                    profiles={profiles}
                    tenantIds={draft.tenant_ids}
                    connectors={connectors}
                    pythonTools={pythonTools}
                    jiraDirect={jiraDirect}
                    fieldPaths={upstreamFieldPaths(graph, node.id)}
                    definitions={items}
                    onChange={(config) => {
                      setGraph({
                        ...graph,
                        nodes: graph.nodes.map((n) =>
                          n.id === node.id ? { ...n, config } : n,
                        ),
                      });
                    }}
                  />
                </fieldset>
                )}
                {!invalidStep && <SubflowPanel
                  key={node.id}
                  node={node}
                  definitions={items}
                  onOpen={(target) => open(target, true)}
                />}
              </aside>
            )}
        </section>
      )}
      {tab === "code" && graph && parsed && (
        <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {parsed.error !== null ? (
              <p role="alert" className="min-w-0 flex-1 break-words text-destructive">{parsed.error}</p>
            ) : (
              <p role="status" className="text-muted-foreground">
                Valid graph JSON · {parsed.graph.nodes.length} steps · {parsed.graph.edges.length} connections
              </p>
            )}
            {!readOnly && <div className="flex gap-2">
              <button className={studioButton} disabled={!parsed.graph}
                onClick={() => setGraphText(pretty(parsed.graph))}>Format JSON</button>
              <button className={studioButton} disabled={graphText === null}
                onClick={() => {
                  if (unsaved && !confirm("Discard your code changes and restore the saved draft?")) return;
                  setGraphText(null);
                  setMessage("");
                  setSaveError("");
                  setActionError("");
                  setPanel(null);
                }}>Reset to saved</button>
            </div>}
          </div>
          <textarea aria-label="Graph JSON" readOnly={readOnly} spellCheck={false}
            aria-invalid={!!parsed.error} wrap="off"
            className="min-h-48 w-full flex-1 resize-none rounded-xl border bg-card p-4 font-mono text-sm leading-6 focus-visible:-outline-offset-2"
            value={graphText ?? pretty(graph)}
            onChange={event => setGraphText(event.target.value)} />
        </section>
      )}
      {tab === "editor" && draft.kind === "agent" && (
        <section className="mx-auto w-full max-w-5xl min-h-0 flex-1 space-y-5 overflow-y-auto pb-6">
          <div className="rounded-xl border bg-card p-5">
            <h2 className="text-lg font-semibold">Investigation behavior</h2>
            <p className="mb-5 mt-1 text-sm text-muted-foreground">
              Choose a model, give clear instructions, and allow only the tools
              this specialist needs.
            </p>
            {invalidAgent ? (
              <p role="alert">Fix the advanced JSON to continue editing.</p>
            ) : (
              <fieldset disabled={readOnly}>
                <NodeFields
                  node={{
                    id: "agent",
                    type: "llm_tools",
                    config: configuration!,
                  }}
                  value={configuration!}
                  profiles={profiles}
                  tenantIds={draft.tenant_ids}
                  connectors={connectors}
                  pythonTools={pythonTools}
                  definitions={items}
                  onChange={(cfg) => setAgentJson(pretty(cfg))}
                />
              </fieldset>
            )}
          </div>
          {!invalidAgent && (
            <SubflowPanel
              node={{ id: "agent", type: "llm_tools", config: configuration! }}
              definitions={items}
              onOpen={(target) => open(target, true)}
            />
          )}
          <details className="rounded-xl border p-4">
            <summary className="text-sm">Advanced agent JSON</summary>
            <textarea
              aria-label="Agent configuration"
              className={field + " min-h-96 font-mono text-xs"}
              value={agentJson}
              readOnly={readOnly}
              onChange={(e) => setAgentJson(e.target.value)}
            />
          </details>
        </section>
      )}
      {tab === "entry" && (
        <section className="mx-auto w-full max-w-3xl min-h-0 flex-1 space-y-5 overflow-y-auto rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Connect an alert source</h2>
          <p className="text-sm text-muted-foreground">
            Each tenant uses a fixed ingestion URL and a separate entry
            credential. Your login password is not an ingestion credential.
          </p>
          {!draft.active_revision ? (
            <p>Publish this workflow before creating an ingestion endpoint.</p>
          ) : (
            <>
              <TenantSelection
                label="Ingestion tenant"
                value={entryTenant ? [entryTenant] : []}
                onChange={(ids) => {
                  setEntryTenant(ids[0] || "");
                  setCredential(null);
                }}
              />
              {entryTenant && !draft.tenant_ids.includes(entryTenant) ? (
                <p role="alert">
                  This tenant is not authorized. Add it in Settings and save
                  before continuing.
                </p>
              ) : (
                entryTenant && (
                  <>
                    {entryTrigger !== "jira" && <>
                    <p className="text-xs text-muted-foreground">
                      Fixed REST entry
                    </p>
                    <code className="block break-all rounded-lg bg-muted p-3 text-xs">
                      /api/v2/workflows/{draft.code}/tenants/{entryTenant}
                      /ingest
                    </code>
                    </>}
                    {entryTrigger !== "rest" && <details open={entryTrigger === "jira" || undefined}>
                      <summary className="text-sm">
                        Jira connection restrictions
                      </summary>
                      <label className="mt-3 block text-sm">
                        Allowed connection IDs
                        <input
                          className={field}
                          placeholder="Comma-separated connection IDs"
                          value={jiraConnections}
                          onChange={(e) => setJiraConnections(e.target.value)}
                        />
                      </label>
                    </details>}
                    <button
                      className={studioButton}
                      disabled={busy || readOnly || unsaved}
                      onClick={() => {
                        if (
                          confirm(
                            "Generate or rotate the entry token? Any previous token stops working immediately.",
                          )
                        )
                          action(async () =>
                            setCredential(
                              await workflowRequest(
                                "/admin/workflow-definitions/workflow/" +
                                  draft.code +
                                  "/entry-credentials",
                                "POST",
                                {
                                  tenant_id: entryTenant,
                                  jira_connection_ids: (entryTrigger === "rest" ? "" : jiraConnections)
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                },
                              ),
                            ),
                          );
                      }}
                    >
                      Generate / rotate entry token
                    </button>
                  </>
                )
              )}
              {credential && (
                <section className="space-y-3 rounded-lg border border-warning/40 p-4">
                  <h3 className="font-medium">Copy this token now</h3>
                  <p className="text-sm text-muted-foreground">
                    Shown once and held only in page memory. Do not share
                    screenshots containing it.
                  </p>
                  <code className="block break-all text-xs">
                    {credential.token}
                  </code>
                  <div className="flex gap-2">
                    <button
                      className={studioButton}
                      onClick={() =>
                        navigator.clipboard.writeText(credential.token)
                      }
                    >
                      Copy token
                    </button>
                    <button
                      className={studioButton}
                      onClick={() => setCredential(null)}
                    >
                      Hide token
                    </button>
                  </div>
                  {entryTrigger !== "rest" && <p className="break-all text-xs">
                    Jira workflow URL: {credential.jira_path}
                  </p>}
                </section>
              )}
            </>
          )}
        </section>
      )}
      {tab === "history" && (
        <section className="mx-auto w-full max-w-5xl min-h-0 flex-1 space-y-5 overflow-y-auto pb-6">
          <div>
            <h2 className="text-lg font-semibold">Execution history</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Inspect recorded runs of this {draft.kind}, including its pinned
              version and step results.
            </p>
          </div>
          <div className="max-w-md">
            <TenantSelection
              label="Execution tenant"
              value={runTenant ? [runTenant] : []}
              onChange={(ids) => setRunTenant(ids[0] || "")}
            />
          </div>
          {!draft.draft_version ? <p>Save the draft to view executions.</p>
            : !runTenant ? <p>Select a tenant to view executions.</p>
            : <HistoryList<RunRow> key={runTenant} label="executions"
                path={"/tenants/" + encodeURIComponent(runTenant) + "/runs"}>
              {rows => {
                const runRows = rows.filter(row => row.definition_ref?.startsWith(draft.kind + ":" + draft.code + "@"));
                return !runRows.length ? (
                  <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
                    No recorded executions for this definition in the returned recent
                    runs.
                  </p>
                ) : runRows.map((row) => (
                  <Link
                    className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-sm hover:border-primary"
                    key={row.run_id}
                    href={executionDebugHref(runTenant, row.run_id, true)}
                  >
                    <span className="flex-1 font-mono text-xs">{row.alert_id}</span>
                    <span>{row.state}</span>
                    <span className="text-muted-foreground">
                      {new Date(row.created_at).toLocaleString()}
                    </span>
                    <ChevronRight size={16} />
                  </Link>
                ));
              }}
            </HistoryList>}
        </section>
      )}
      {tab === "versions" && (
        <section className="mx-auto w-full max-w-3xl min-h-0 flex-1 space-y-4 overflow-y-auto pb-6">
          <h2 className="text-lg font-semibold">Published versions</h2>
          <p className="text-sm text-muted-foreground">
            Publishing creates an immutable version. Historical runs continue
            using their original version.
          </p>
          {!draft.draft_version ? <p>No published versions yet.</p> : (
            <HistoryList<Definition> label="versions"
              path={"/admin/workflow-definitions/" + draft.kind + "/" + encodeURIComponent(draft.code) + "/revisions"}>
              {versions => !versions.length ? <p>No published versions yet.</p> : versions.map((row) => (
                <div key={row.revision} className="flex items-center gap-2">
                <button
                  className="flex w-full items-center justify-between rounded-lg border p-4 text-left text-sm"
                  onClick={() => {
                    if (
                      unsaved &&
                      !confirm("Discard unsaved changes to inspect this version?")
                    )
                      return;
                    setCode(null);
                    setSelected(null);
                    setDraft({ ...row, draft_version: row.revision! });
                    setAgentJson(pretty(row.configuration));
                    setReadOnly(true);
                    setTab("editor");
                  }}
                >
                  Version {row.revision}
                  <span className="text-muted-foreground">Inspect read-only →</span>
                </button>
                <PackageActions items={items} kind={row.kind} source={row} revision={row.revision}
                  disabled={busy || unsaved || !!breadcrumbs.length} onCreated={created}/>
                </div>
              ))}
            </HistoryList>
          )}
        </section>
      )}
      {readOnly && (
        <p
          role="status"
          className="rounded-lg border border-warning/40 p-3 text-sm"
        >
          Historical version — read only. Return to the library to edit the
          current draft.
        </p>
      )}
    </section>
  );
}
