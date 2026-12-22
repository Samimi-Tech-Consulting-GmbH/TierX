"use client";

import { useId, useState } from "react";
import {
  Webhook,
  ShieldCheck,
  Shuffle,
  Fingerprint,
  BookOpen,
  Database,
  Plug,
  Code2,
  Network,
  BrainCircuit,
  Bot,
  GitBranch,
  Split,
  Merge,
  LifeBuoy,
  CheckCircle2,
  ArchiveX,
  Search,
  X,
  Plus,
  type LucideIcon,
} from "lucide-react";
import {workflowRequest} from "@/lib/workflows";
import type { FlowNode } from "@/lib/workflows";
import { profileUnavailable, providerLabel, toolModeLabel, type ModelProfileOption } from "@/lib/workflow-model-profiles";
import { PlaybookMultiSelect } from "./playbook-multi-select";

type Definition = {
  title: string;
  description: string;
  group: string;
  icon: LucideIcon;
  color: string;
};
export const NODE_DESIGN: Record<string, Definition> = {
  set_variables: {
    title: "Set variables",
    description: "Save literals or values from this execution path",
    group: "Receive & prepare",
    icon: Code2,
    color: "var(--tx-on-brand-container)",
  },
  jira_add_comment: {
    title: "Add Jira comment",
    description: "Post directly to the triggering issue using a Jira direct connection",
    group: "Finish",
    icon: Webhook,
    color: "var(--tx-on-brand-container)",
  },
  python_tool: {
    title: "Python tool",
    description: "Run a published Python function in an isolated container",
    group: "Gather context",
    icon: Code2,
    color: "var(--tx-context)",
  },
  playbook_call: {
    title: "Playbook subflow",
    description: "Run a reusable investigation flow",
    group: "Gather context",
    icon: BookOpen,
    color: "var(--tx-context)",
  },
  playbook_selector: {
    title: "Playbook router",
    description: "Static or model selection with an explicit fallback",
    group: "Gather context",
    icon: GitBranch,
    color: "var(--tx-context)",
  },
  agent: {
    title: "Specialist agent",
    description: "Delegate to a bounded reusable agent",
    group: "Investigate",
    icon: Bot,
    color: "var(--tx-on-warning-container)",
  },
  kb_deterministic: {
    title: "Deterministic knowledge",
    description: "Exact entities, CIDRs and lexical evidence",
    group: "Gather context",
    icon: Database,
    color: "var(--tx-context)",
  },
  kb_semantic: {
    title: "Semantic knowledge",
    description: "Retrieve related document evidence",
    group: "Gather context",
    icon: Search,
    color: "var(--tx-context)",
  },
  persist_analysis: {
    title: "Save analysis",
    description: "Persist the initiating alert's result",
    group: "Finish",
    icon: ArchiveX,
    color: "var(--tx-on-success-container)",
  },
  notify_jira: {
    title: "Notify Jira",
    description: "Deliver the chosen result to the originating issue",
    group: "Finish",
    icon: Webhook,
    color: "var(--tx-on-brand-container)",
  },
  webhook: {
    title: "Webhook output",
    description: "Deliver structured output through an approved connector",
    group: "Finish",
    icon: Webhook,
    color: "var(--tx-on-brand-container)",
  },
  search_alerts:{title:"Search alerts",description:"Add matching alerts to context",group:"Gather context",icon:Search,color:"var(--tx-on-brand-container)"},
  search_correlations:{title:"Search correlations",description:"Find clusters and related alerts",group:"Gather context",icon:Network,color:"var(--tx-on-brand-container)"},
  create_alert:{title:"Create alert",description:"Turn context into an alert",group:"Receive & prepare",icon:ShieldCheck,color:"var(--tx-on-brand-container)"},
  save_cluster_analysis:{title:"Save cluster analysis",description:"Save a result for each selected cluster",group:"Finish",icon:Database,color:"var(--tx-on-brand-container)"},
  entry: {
    title: "Alert entry",
    description: "Receive an alert and start this flow",
    group: "Receive & prepare",
    icon: Webhook,
    color: "var(--tx-on-brand-container)",
  },
  validation: {
    title: "Validate",
    description: "Check required fields and schema",
    group: "Receive & prepare",
    icon: ShieldCheck,
    color: "var(--tx-on-brand-container)",
  },
  normalization: {
    title: "Normalize",
    description: "Map source fields into a common shape",
    group: "Receive & prepare",
    icon: Shuffle,
    color: "var(--tx-on-brand-container)",
  },
  fingerprint: {
    title: "Deduplicate",
    description: "Identify repeated alerts",
    group: "Receive & prepare",
    icon: Fingerprint,
    color: "var(--tx-on-brand-container)",
  },
  playbook: {
    title: "Resolve playbook",
    description: "Select investigation instructions",
    group: "Gather context",
    icon: BookOpen,
    color: "var(--tx-context)",
  },
  knowledge_base: {
    title: "Knowledge enrichment",
    description: "Retrieve tenant documents and CIDR context",
    group: "Gather context",
    icon: Database,
    color: "var(--tx-context)",
  },
  enrichment_action: {
    title: "Registered action",
    description: "Call an existing context provider",
    group: "Gather context",
    icon: Plug,
    color: "var(--tx-context)",
  },
  tool_call: {
    title: "Tool call",
    description: "Call an approved REST or MCP tool",
    group: "Gather context",
    icon: Plug,
    color: "var(--tx-context)",
  },
  correlation: {
    title: "Correlate & cluster",
    description: "Group alerts with shared evidence",
    group: "Investigate",
    icon: Network,
    color: "var(--tx-on-warning-container)",
  },
  llm_analysis: {
    title: "Analyze",
    description: "Produce a validated analysis result",
    group: "Investigate",
    icon: BrainCircuit,
    color: "var(--tx-on-warning-container)",
  },
  llm_tools: {
    title: "Agent",
    description: "Investigate with a bounded set of tools",
    group: "Investigate",
    icon: Bot,
    color: "var(--tx-on-warning-container)",
  },
  decision: {
    title: "Condition",
    description: "Route using a typed comparison",
    group: "Control flow",
    icon: GitBranch,
    color: "var(--tx-on-success-container)",
  },
  fork: {
    title: "Parallel branches",
    description: "Start independent paths",
    group: "Control flow",
    icon: Split,
    color: "var(--tx-on-success-container)",
  },
  join: {
    title: "Join branches",
    description: "Collect every branch in order",
    group: "Control flow",
    icon: Merge,
    color: "var(--tx-on-success-container)",
  },
  catch: {
    title: "Catch & fallback",
    description: "Handle a failure explicitly",
    group: "Control flow",
    icon: LifeBuoy,
    color: "var(--tx-on-warning-container)",
  },
  complete: {
    title: "Output",
    description: "Validate the result and finish",
    group: "Finish",
    icon: CheckCircle2,
    color: "var(--tx-on-success-container)",
  },
  dead_letter: {
    title: "Dead letter",
    description: "Retain a failed alert for inspection",
    group: "Finish",
    icon: ArchiveX,
    color: "var(--tx-on-danger-container)",
  },
};

export function NodeGallery({
  catalog,
  onAdd,
  onClose,
  hasEntry,
  inserting = false,
}: {
  inserting?: boolean;
  onClose: () => void;
  catalog: string[];
  onAdd: (type: string) => void;
  hasEntry: boolean;
}) {
  const [search, setSearch] = useState("");
  const items = catalog.filter((type) => {
    const item = NODE_DESIGN[type];
    return (
      item &&
      `${item.title} ${item.description}`
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  return (
    <aside
      className="absolute inset-y-3 left-3 z-20 flex w-[280px] max-w-[calc(100%-5rem)] flex-col overflow-y-auto rounded-xl border border-border/70 bg-card shadow-2xl"
      aria-label="Node gallery"
    >
      <div className="shrink-0 border-b border-border/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{inserting ? "Insert a step" : "Add a step"}</h2>
          <button
            type="button"
            aria-label="Close step picker"
            className="-mr-2 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {inserting ? "Both sides reconnect automatically. For a decision, the true branch continues." : "Click a node, then connect its ports."}
        </p>
        <label className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-background px-2.5">
          <Search size={14} className="text-muted-foreground" />
          <input
            aria-label="Search nodes"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a node…"
            className="min-w-0 w-full bg-transparent py-2 text-xs outline-none"
          />
        </label>
      </div>
      <div className="min-h-24 flex-1 overflow-y-auto p-2">
        {[
          "Receive & prepare",
          "Gather context",
          "Investigate",
          "Control flow",
          "Finish",
        ]
          .filter((group) =>
            items.some((type) => NODE_DESIGN[type].group === group),
          )
          .map((group) => (
            <section key={group} className="mb-3">
              <h3 className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                {group}
              </h3>
              {Object.keys(NODE_DESIGN)
                .filter(
                  (type) =>
                    items.includes(type) && NODE_DESIGN[type].group === group,
                )
                .map((type) => {
                  const item = NODE_DESIGN[type];
                  const Icon = item.icon;
                  return (
                    <button
                      key={type}
                      disabled={type === "entry" && hasEntry}
                      onClick={() => onAdd(type)}
                      aria-label={`Add ${item.title}`}
                      className="group flex w-full items-center gap-2.5 rounded-lg p-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35"
                    >
                      <span
                        className="rounded-lg p-2"
                        style={{
                          background: `color-mix(in srgb, ${item.color} 12%, transparent)`,
                          color: item.color,
                        }}
                      >
                        <Icon size={17} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium">
                          {item.title}
                        </span>
                        <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                          {item.description}
                        </span>
                      </span>
                      <Plus
                        size={13}
                        className="shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100"
                      />
                    </button>
                  );
                })}
            </section>
          ))}
        {!items.length && (
          <p className="p-3 text-xs text-muted-foreground">
            No matching nodes.
          </p>
        )}
      </div>
    </aside>
  );
}

const inputClass =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-primary";
export type AvailableConnector = {
  connector_code: string;
  name: string;
  tools: {
    name: string;
    input_schema: { properties?: Record<string, unknown> };
  }[];
};
export type JiraDirectConnection = {
  code: string;
  name: string;
  cloud_id: string;
  project_keys: string[];
  tenant_ids: string[];
  enabled: boolean;
  revision: number;
};
type Assignment = { path: string } | { value: unknown } | { invalid_json: string };

function PathInput({ label, value, paths, onChange }: {
  label: string; value: string; paths: string[]; onChange: (path: string) => void;
}) {
  const id = useId();
  return <label className="block space-y-1.5 text-xs text-muted-foreground">
    {label}
    <input className={inputClass} list={id} value={value}
      placeholder="Choose a field or enter a path" onChange={(e) => onChange(e.target.value)} />
    <datalist id={id}>{paths.map((path) => <option key={path} value={path} />)}</datalist>
  </label>;
}

function LiteralInput({ assignment, onChange }: {
  assignment: { value: unknown } | { invalid_json: string }; onChange: (assignment: Assignment) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = "invalid_json" in assignment;
  return <label className="block space-y-1.5 text-xs text-muted-foreground">
    JSON literal
    <textarea className={inputClass} aria-invalid={invalid} value={draft ??
      (invalid ? assignment.invalid_json : JSON.stringify(assignment.value))}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        try { onChange({ value: JSON.parse(raw) }); }
        catch { onChange({ invalid_json: raw }); }
      }} />
    {invalid && <span role="alert">Enter valid JSON; use quotes for text.</span>}
  </label>;
}

export function NodeFields({
  node,
  value,
  onChange,
  profiles,
  connectors = [],
  pythonTools = [],
  definitions = [],
  workflowEntry = false,
  tenantIds = [],
  jiraDirect = [],
  fieldPaths = [],
}: {
  node: FlowNode;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  profiles: ModelProfileOption[];
  tenantIds?: string[];
  workflowEntry?: boolean;
  connectors?: AvailableConnector[];
  pythonTools?: { code: string; name: string }[];
  jiraDirect?: JiraDirectConnection[];
  fieldPaths?: string[];
  definitions?: {
    kind: string;
    code: string;
    name: string;
    enabled?: boolean;
    active_revision?: number;
  }[];
}) {
  const set = (key: string, item: unknown) =>
    onChange({ ...value, [key]: item });
  const [preview,setPreview]=useState("");
  const create=value.create_alert??!["manual","schedule"].includes(String(value.trigger));
  const paths = [...new Set([...fieldPaths,"trigger.input","alerts","correlations", "trigger.jira.issue_id", "trigger.jira.issue_key",
    "trigger.jira.project_key", "alert.alert_id", "alert.alert_analysis"])];
  const path = (key: string, label: string) => <PathInput key={key} label={label}
    paths={paths} value={String(value[key] ?? "")} onChange={(input) => {
      if (input) set(key, input);
      else { const next = { ...value }; delete next[key]; onChange(next); }
    }} />;
  const profileOptions = (needsTools: boolean) => {
    const selected = String(value.profile_code || "");
    return <>
      {selected && !profiles.some((profile) => profile.profile_code === selected) && (
        <option value={selected} disabled>{selected} · Unavailable</option>
      )}
      {profiles.map((profile) => {
        const reason = profileUnavailable(profile, needsTools, tenantIds);
        const label = [profile.profile_code, providerLabel(profile.provider), profile.model,
          reason || `Tested · ${toolModeLabel(profile.tool_mode)}`].filter(Boolean).join(" · ");
        return <option key={profile.profile_code} value={profile.profile_code} disabled={Boolean(reason)}>{label}</option>;
      })}
    </>;
  };
  const text = (key: string, label: string, placeholder = "") => (
    <label
      key={key}
      className="block space-y-1.5 text-xs text-muted-foreground"
    >
      {label}
      <input
        className={inputClass}
        value={String(value[key] ?? "")}
        placeholder={placeholder}
        onChange={(e) => {
          if (!e.target.value) {
            const next = { ...value };
            delete next[key];
            onChange(next);
          } else set(key, e.target.value);
        }}
      />
    </label>
  );
  const number = (
    key: string,
    label: string,
    fallback: number,
    min: number,
    max: number,
  ) => (
    <label
      key={key}
      className="block space-y-1.5 text-xs text-muted-foreground"
    >
      {label}
      <input
        type="number"
        step={key === "threshold" ? 0.01 : 1}
        min={min}
        max={max}
        className={inputClass}
        value={Number(value[key] ?? fallback)}
        onChange={(e) => set(key, e.target.valueAsNumber)}
      />
    </label>
  );
  const list = (key: string, label: string) => (
    <label
      key={key}
      className="block space-y-1.5 text-xs text-muted-foreground"
    >
      {label}
      <textarea
        className={inputClass}
        rows={3}
        value={
          Array.isArray(value[key]) ? (value[key] as string[]).join("\n") : ""
        }
        onChange={(e) => set(key, e.target.value.split("\n").filter(Boolean))}
      />
      <span className="block text-[10px]">One value per line.</span>
    </label>
  );
  return (
    <div className="space-y-4">
      {["agent", "playbook_call"].includes(node.type) && (
        <>
          <label className="block space-y-1.5 text-xs">
            {node.type === "agent" ? "Agent" : "Playbook"}
            <select
              className={inputClass}
              value={String(value.definition_code || "")}
              onChange={(e) => set("definition_code", e.target.value)}
            >
              <option value="">Select a published definition</option>
              {definitions
                .filter(
                  (item) =>
                    item.kind ===
                    (node.type === "agent" ? "agent" : "playbook"),
                )
                .map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
          {value.revision
            ? number("revision", "Pinned revision", 1, 1, 100000)
            : null}
        </>
      )}
      {node.type === "playbook_selector" && (
        <>
          <label className="block space-y-1.5 text-xs">
            Selection mode
            <select
              className={inputClass}
              value={String(value.mode || "static")}
              onChange={(e) => set("mode", e.target.value)}
            >
              <option value="static">Static only</option>
              <option value="model">Static then LLM selector</option>
              <option value="model_only">LLM selector only</option>
            </select>
          </label>
          {value.mode !== "model_only" && (
            <MappingFields
              legend="Static routing · alert type → playbook code"
              targetLabel="Alert type"
              sourceLabel="Playbook code"
              value={(value.mappings || {}) as Record<string, string>}
              onChange={(mapping) => set("mappings", mapping)}
            />
          )}
          <label className="block space-y-1.5 text-xs">
            Fallback playbook
            <select
              className={inputClass}
              value={String(value.fallback || "")}
              onChange={(e) => set("fallback", e.target.value)}
            >
              <option value="">Select required fallback</option>
              {!!value.fallback &&
                !definitions.some(
                  (item) =>
                    item.kind === "playbook" &&
                    item.code === value.fallback &&
                    item.enabled !== false &&
                    !!item.active_revision,
                ) && (
                  <option value={String(value.fallback)} disabled>
                    Unavailable playbook · {String(value.fallback)}
                  </option>
                )}
              {definitions
                .filter(
                  (item) =>
                    item.kind === "playbook" &&
                    item.enabled !== false &&
                    !!item.active_revision,
                )
                .map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
          {["model", "model_only"].includes(String(value.mode)) && (
            <>
              <label className="block space-y-1.5 text-xs">
                Routing model profile
                <select
                  className={inputClass}
                  value={String(value.profile_code || "")}
                  onChange={(event) => set("profile_code", event.target.value)}
                >
                  <option value="">Select a routing model</option>
                  {profileOptions(false)}
                </select>
              </label>
              <PlaybookMultiSelect
                items={definitions.filter(
                  (item) =>
                    item.kind === "playbook" &&
                    item.enabled !== false &&
                    !!item.active_revision,
                )}
                value={(value.candidates || []) as string[]}
                onChange={(codes) => set("candidates", codes)}
              />
              {number("threshold", "Minimum selection confidence", 0.7, 0, 1)}
              {number("max_selected", "Maximum selected playbooks", 1, 1, 4)}
              <p className="text-xs text-muted-foreground">
                Multi-selection runs evidence-only playbooks and waits for all
                of them. Persist and notify once in the parent workflow.
              </p>
            </>
          )}
        </>
      )}
      {["kb_deterministic", "kb_semantic"].includes(node.type) &&
        number("top_k", "Maximum retrieved chunks", 5, 1, 20)}
      {node.type === "persist_analysis" &&
        path("input_path", "Analysis result path")}
      {node.type === "set_variables" && (() => {
        const assignments = Object.entries((value.assignments ?? {}) as Record<string, Assignment>);
        const save = (items: [string, Assignment][]) => set("assignments", Object.fromEntries(items));
        return <fieldset className="space-y-3">
          <legend className="text-xs text-muted-foreground">Variables saved on this path</legend>
          {assignments.map(([name, raw], index) => {
            const assignment = raw && typeof raw === "object" ? raw : { value: null };
            const change = (newName: string, spec: Assignment) => save(assignments.map(
              (row, i) => i === index ? [newName, spec] : row));
            const fromPath = "path" in assignment;
            return <div key={index} className="space-y-2 rounded border p-2">
              <label className="block text-xs">Variable name
                <input className={inputClass} value={name} onChange={(e) => {
                  if (!assignments.some(([key], i) => i !== index && key === e.target.value))
                    change(e.target.value, assignment);
                }} />
              </label>
              <label className="block text-xs">Source type
                <select className={inputClass} value={fromPath ? "path" : "literal"}
                  onChange={(e) => change(name, e.target.value === "path" ? { path: "" } : { value: null })}>
                  <option value="path">Field path</option><option value="literal">JSON literal</option>
                </select>
              </label>
              {fromPath ? <PathInput label="Source field path" value={assignment.path} paths={paths}
                onChange={(input) => change(name, { path: input })} /> :
                <LiteralInput assignment={assignment} onChange={(spec) => change(name, spec)} />}
              <button type="button" className="text-xs underline"
                onClick={() => save(assignments.filter((_, i) => i !== index))}>Remove variable</button>
            </div>;
          })}
          <button type="button" className="rounded border px-3 py-2 text-xs" disabled={assignments.length >= 64}
            onClick={() => {
              let i = 1;
              while (assignments.some(([key]) => key === `variable_${i}`)) i += 1;
              save([...assignments, [`variable_${i}`, { path: "" }]]);
            }}>Add variable</button>
        </fieldset>;
      })()}
      {node.type === "jira_add_comment" && <>
        <label className="block space-y-1.5 text-xs">Jira direct connection
          <select className={inputClass} value={String(value.connection_code ?? "")}
            onChange={(e) => set("connection_code", e.target.value)}>
            <option value="">Select a connection</option>
            {!!value.connection_code && !jiraDirect.some((item) => item.code === value.connection_code) &&
              <option value={String(value.connection_code)} disabled>{String(value.connection_code)} · Unavailable</option>}
            {jiraDirect.map((item) => <option key={item.code} value={item.code}
              disabled={!item.enabled || tenantIds.some((id) => !item.tenant_ids.includes(id))}>{item.name}</option>)}
          </select>
        </label>
        {path("issue_path", "Triggering issue ID or key path")}
        <label className="block space-y-1.5 text-xs">Comment source
          <select className={inputClass} value={"comment_path" in value ? "path" : "literal"}
            onChange={(e) => {
              const next = { ...value };
              delete next.comment;
              delete next.comment_path;
              next[e.target.value === "path" ? "comment_path" : "comment"] = "";
              onChange(next);
            }}>
            <option value="literal">Plain text</option><option value="path">Field path</option>
          </select>
        </label>
        {"comment_path" in value ?
          <PathInput label="Comment text path" paths={paths} value={String(value.comment_path)}
            onChange={(input) => set("comment_path", input)} /> :
          <label className="block space-y-1.5 text-xs">Comment text
            <textarea className={inputClass} value={String(value.comment ?? "")}
              onChange={(e) => set("comment", e.target.value)} />
          </label>}
        <p className="text-xs text-muted-foreground">Posts during execution. This does not use or replace Notify Jira.</p>
      </>}
      {node.type === "notify_jira" &&
        text(
          "input_path",
          "Result to notify (optional)",
          "alert.alert_analysis",
        )}
      {node.type === "webhook" && (
        <>
          {text("connector_code", "Approved connector code")}
          {text("tool_name", "Approved tool")}
          {!value.data_paths && path("input_path", "Output path (optional)")}
          <MappingFields legend="Or map named fields into webhook data" paths={paths}
            value={(value.data_paths || {}) as Record<string, string>} onChange={(mapping) => {
              const next = { ...value };
              if (Object.keys(mapping).length) { delete next.input_path; next.data_paths = mapping; }
              else delete next.data_paths;
              onChange(next);
            }} />
        </>
      )}
      {["search_alerts","search_correlations"].includes(node.type)&&<>
        <label>Result limit (1–200)<input className={inputClass} type="number" min={1} max={200} value={Number(value.limit??50)} onChange={e=>set("limit",Number(e.target.value))}/></label>
        <p className="text-xs">Use q, status, severity, alert_id, cluster_id, since_hours, created_after or created_before. Dates use ISO 8601.</p>
        <ObjectField label="Filters" value={value.filters} save={v=>set("filters",v)}/>
        <ObjectField label="Filters from paths (e.g. q → trigger.input.host)" value={value.filter_paths} save={v=>set("filter_paths",v)}/>
        {node.type==="search_correlations"&&<label><input type="checkbox" checked={!!value.include_members} onChange={e=>set("include_members",e.target.checked)}/> Include member alerts</label>}
      </>}
      {node.type==="create_alert"&&<>{text("source_system","Source system")}{text("alert_type","Alert type")}{path("input_path","Payload object path")}</>}
      {node.type==="save_cluster_analysis"&&<>{path("input_path","Analysis result path")}<p>Only manually selected clusters receive this result. Member alerts stay unchanged.</p></>}
      {["llm_analysis","llm_tools"].includes(node.type)&&<label className="block text-xs">Evidence paths (comma separated; blank uses normalized alert)
      <input className={inputClass} placeholder="trigger.input, alerts, correlations" key={node.id} defaultValue={(value.context_paths as string[]|undefined)?.join(", ")} onChange={e=>set("context_paths",e.target.value.trim()?e.target.value.split(",").map(s=>s.trim()).filter(Boolean):undefined)}/></label>}
      {node.type === "entry" && (
        <>
          <p className="rounded-lg bg-brand-container p-3 text-xs leading-5 text-muted-foreground">
            Start a run with JSON input. Connect its success port
            to the first processing step.
          </p>
          {workflowEntry && <label className="block space-y-1.5 text-xs text-muted-foreground">
            Entry trigger
            <select
              className={inputClass}
              value={String(value.trigger || "")}
              onChange={(e) =>
                onChange({
                  trigger: e.target.value || undefined,
                  ...(["manual","schedule"].includes(e.target.value)?{create_alert:false}:{}),
                  ...(e.target.value === "jira" ? { input_mode: "raw" } : {}),
                })
              }
            >
              <option value="">Unspecified (existing workflows / subflows)</option>
              <option value="rest">REST / webhook</option>
              <option value="jira">Jira</option>
              <option value="manual">Manual</option>
              <option value="schedule">Schedule</option>
            </select>
          </label>}
          {workflowEntry&&<label className="block text-xs">Run mode<select className={inputClass} value={create?"alert":"context"} onChange={e=>set("create_alert",e.target.value==="alert")}>
          <option value="alert">Create alert</option><option value="context">Context only</option></select></label>}
          {value.trigger==="schedule"&&<>
            {text("cron","Cron (minute hour day month weekday)","0 * * * *")}{text("timezone","Timezone","UTC")}
            <button type="button" className="text-sm text-primary" onClick={()=>workflowRequest<{next:string}>("/workflows/schedule/preview","POST",value).then(r=>setPreview(r.next)).catch(e=>setPreview(String(e)))}>Preview next run</button>
            <p className="text-xs">{preview}</p>
            <ObjectField label="Scheduled JSON" value={value.input} save={v=>set("input",v)}/>
            <label><input type="checkbox" checked={!!value.schedule_enabled} onChange={e=>set("schedule_enabled",e.target.checked)}/> Enable on publish</label>
            {!!create&&<>{text("source_system","Source system")}{text("alert_type","Alert type")}</>}
          </>}
          {!!create&&value.trigger!=="schedule"&&<><label className="block space-y-1.5 text-xs text-muted-foreground">
            Input mode
            <select
              className={inputClass}
              value={String(value.input_mode || "envelope")}
              disabled={value.trigger === "jira"}
              onChange={(e) => set("input_mode", e.target.value)}
            >
              <option value="envelope">Alert envelope</option>
              <option value="raw">Raw provider JSON</option>
            </select>
          </label>
          {value.input_mode === "raw" && (
            <>
              {text("source_system", "Source system", "SPLUNK")}
              {text(
                "alert_type",
                "Alert type",
                "splunk.notable.endpoint_malware",
              )}
              {text(
                "timestamp_path",
                "Original timestamp path",
                "result._time",
              )}
            </>
          )}</>}
        </>
      )}
      {["validation", "normalization"].includes(node.type) && (
        <>
          {text(
            "schema_id",
            "Schema ID (optional)",
            "Use the alert type’s active schema",
          )}
          {value.schema_id
            ? number("schema_version", "Schema revision", 1, 1, 100000)
            : null}
          {node.type === "validation" &&
            list("critical_fields", "Required normalized field names")}
          <MappingFields
            value={(value.field_mapping || {}) as Record<string, string>}
            onChange={(mapping) => set("field_mapping", mapping)}
          />
        </>
      )}
      {node.type === "fingerprint" && (
        <>
          {list("fields", "Fingerprint field paths")}
          {number("window_hours", "Duplicate window (hours)", 24, 1, 168)}
        </>
      )}
      {node.type === "playbook" && (
        <>
          {text("playbook_id", "Playbook ID", "Resolve from alert type")}
          {value.playbook_id
            ? number("version", "Playbook revision", 1, 1, 100000)
            : null}
        </>
      )}
      {node.type === "knowledge_base" && (
        <>
          <div className="rounded-lg border border-border p-3 text-xs">
            <div className="font-medium">Deterministic evidence</div>
            <p className="mt-1 text-muted-foreground">
              Exact entities, CIDR containment, and lexical matching.
            </p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.retrieval_mode === "hybrid"}
              onChange={(e) =>
                set(
                  "retrieval_mode",
                  e.target.checked ? "hybrid" : "deterministic",
                )
              }
            />
            <span>
              Include semantic evidence
              <span className="mt-1 block text-xs text-muted-foreground">
                Mem0 + Qdrant. Deterministic evidence remains available when
                semantic retrieval is unavailable.
              </span>
            </span>
          </label>
          {number("top_k", "Maximum retrieved chunks", 5, 1, 20)}
        </>
      )}
      {node.type === "enrichment_action" &&
        text("action_code", "Registered action code")}
      {node.type === "python_tool" && (
        <label className="block space-y-2 text-xs">
          Published Python tool
          <select
            className={inputClass}
            value={String(value.python_tool_code || "")}
            onChange={(e) => set("python_tool_code", e.target.value)}
          >
            <option value="">Select a published tool</option>
            {pythonTools.map((tool) => (
              <option key={tool.code} value={tool.code}>
                {tool.name}
              </option>
            ))}
          </select>
          <p className="text-muted-foreground">
            The alert and optional cluster snapshot are supplied automatically.
            Tenant grants are checked at execution.
          </p>
        </label>
      )}
      {node.type === "tool_call" && (
        <>
          <label className="block space-y-1.5 text-xs text-muted-foreground">
            Connector
            <select
              className={inputClass}
              value={String(value.connector_code || "")}
              onChange={(e) =>
                onChange({
                  ...value,
                  connector_code: e.target.value,
                  tool_name: "",
                })
              }
            >
              <option value="">Select an authorized connector</option>
              {connectors.map((c) => (
                <option key={c.connector_code} value={c.connector_code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-xs text-muted-foreground">
            Tool
            <select
              className={inputClass}
              value={String(value.tool_name || "")}
              onChange={(e) => set("tool_name", e.target.value)}
            >
              <option value="">Select an approved tool</option>
              {connectors
                .find((c) => c.connector_code === value.connector_code)
                ?.tools.map((t) => (
                  <option key={t.name}>{t.name}</option>
                ))}
            </select>
          </label>
          <MappingFields
            value={(value.argument_paths || {}) as Record<string, string>}
            paths={paths}
            onChange={(mapping) => set("argument_paths", mapping)}
          />
          <p className="text-xs text-muted-foreground">
            Map argument names to normalized alert paths. When connected to an
            agent, the agent supplies validated arguments.
          </p>
        </>
      )}
      {node.type === "correlation" && (
        <>
          {text("group", "Correlation group (empty = tenant shared pool)")}
          {number("lookback_hours", "Lookback (hours)", 24, 1, 24)}
          {number("grouping_hours", "Grouping window (hours)", 24, 1, 24)}
        </>
      )}
      {node.type.startsWith("llm_") && (
        <>
          <label className="block space-y-1.5 text-xs text-muted-foreground">
            LLM profile
            <select
              className={inputClass}
              value={String(value.profile_code || "")}
              onChange={(e) => set("profile_code", e.target.value)}
            >
              <option value="">Select a tested profile</option>
              {profileOptions(node.type === "llm_tools")}
            </select>
          </label>
          <label className="block space-y-1.5 text-xs text-muted-foreground">
            Instructions
            <textarea
              rows={5}
              className={inputClass}
              value={String(value.prompt || "")}
              onChange={(e) => set("prompt", e.target.value)}
              placeholder="Use only supplied evidence. Explain uncertainty."
            />
          </label>
          {node.type === "llm_tools" && (
            <>
              <fieldset className="space-y-3 rounded-lg border p-3">
                <legend className="px-1 text-xs font-medium">
                  Approved capabilities
                </legend>
                <p className="text-xs text-muted-foreground">
                  Select up to ten tools or reusable investigators. The agent
                  cannot call anything outside this list.
                </p>
                {[
                  { code: "alert_evidence", name: "Current alert evidence" },
                  {
                    code: "cluster_evidence",
                    name: "Related cluster evidence",
                  },
                  { code: "knowledge_base", name: "Search tenant knowledge" },
                  ...pythonTools.map((tool) => ({
                    code: `python:${tool.code}`,
                    name: `Python · ${tool.name}`,
                  })),
                  ...connectors.flatMap((c) =>
                    c.tools.map((t) => ({
                      code: `connector:${c.connector_code}:${t.name}`,
                      name: `${c.name} · ${t.name}`,
                    })),
                  ),
                  ...definitions
                    .filter((d) => ["agent", "playbook"].includes(d.kind))
                    .map((d) => ({
                      code: `${d.kind}:${d.code}`,
                      name: `${d.kind === "agent" ? "Agent" : "Playbook"} · ${d.name}`,
                    })),
                  ...((value.tools || []) as string[])
                    .filter(
                      (code) =>
                        ![
                          "alert_evidence",
                          "cluster_evidence",
                          "knowledge_base",
                        ].includes(code) &&
                        !pythonTools.some(
                          (tool) => code === `python:${tool.code}`,
                        ) &&
                        !connectors.some((c) =>
                          c.tools.some(
                            (t) =>
                              code ===
                              `connector:${c.connector_code}:${t.name}`,
                          ),
                        ) &&
                        !definitions.some(
                          (d) => code === `${d.kind}:${d.code}`,
                        ),
                    )
                    .map((code) => ({
                      code,
                      name: `Unavailable capability · ${code}`,
                    })),
                ].map((tool) => {
                  const chosen = (value.tools || []) as string[];
                  return (
                    <label
                      key={tool.code}
                      className="flex items-start gap-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={chosen.includes(tool.code)}
                        disabled={
                          !chosen.includes(tool.code) && chosen.length >= 10
                        }
                        onChange={(e) =>
                          set(
                            "tools",
                            e.target.checked
                              ? [...chosen, tool.code]
                              : chosen.filter((code) => code !== tool.code),
                          )
                        }
                      />
                      <span>{tool.name}</span>
                    </label>
                  );
                })}
              </fieldset>
              {number("max_rounds", "Maximum model rounds", 5, 1, 5)}
              {number("max_calls", "Maximum tool calls", 10, 1, 10)}
            </>
          )}
        </>
      )}
      {node.type === "decision" && (
        <>
          {path("path", "Input field path")}
          <label className="block space-y-1.5 text-xs text-muted-foreground">
            Comparison
            <select
              className={inputClass}
              value={String(value.operator || "exists")}
              onChange={(e) => set("operator", e.target.value)}
            >
              {Object.entries({
                exists: "Exists",
                eq: "Equals",
                ne: "Does not equal",
                in: "Is in list",
                contains: "Contains",
                gt: "Greater than",
                gte: "Greater than or equal",
                lt: "Less than",
                lte: "Less than or equal",
                cidr_contains: "IP is inside CIDR",
              }).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {value.operator !== "exists" && (
            <TypedValue
              value={value.value}
              onChange={(item) => set("value", item)}
            />
          )}
        </>
      )}
      {node.type === "fork" && (
        <>
          {list("branches", "Branch names (ordered)")}
          {text("join_id", "Paired join node ID")}
        </>
      )}
      {node.type === "join" && text("fork_id", "Paired fork node ID")}
      {["complete", "dead_letter"].includes(node.type) && (
        <p className="text-xs leading-5 text-muted-foreground">
          This is a terminal node. It has no outgoing execution connections.
        </p>
      )}
      {node.type === "complete" &&
        path("output_path", "Structured result path (optional)")}
      {node.type === "catch" && (
        <p className="text-xs leading-5 text-muted-foreground">
          Set the replacement and its output schema in advanced configuration.
          The original failure is retained.
        </p>
      )}
      {["llm_analysis", "llm_tools", "complete"].includes(node.type) && (
        <OutputSchemaFields
          value={value.output_schema as Record<string, unknown> | undefined}
          onChange={(schema) => set("output_schema", schema)}
        />
      )}
    </div>
  );
}

function OutputSchemaFields({
  value,
  onChange,
}: {
  value?: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}) {
  const properties = (value?.properties || {}) as Record<
    string,
    Record<string, unknown>
  >;
  const required = (value?.required || []) as string[];
  const update = (
    next: Record<string, Record<string, unknown>>,
    keys = required,
  ) =>
    onChange({
      ...value,
      type: "object",
      properties: next,
      required: keys,
      additionalProperties: false,
    });
  return (
    <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
      <legend className="px-1 text-xs font-medium">Structured output</legend>
      {!value && (
        <p className="text-[11px] text-muted-foreground">
          Analysis uses the standard analysis contract unless you define fields
          here. Output nodes require an explicit contract when storing an agent
          result.
        </p>
      )}
      {Object.entries(properties).map(([name, schema], index) => (
        <div
          key={index}
          className="space-y-1 rounded border border-border/50 p-2"
        >
          <input
            aria-label={`Output field ${index + 1}`}
            className={inputClass}
            value={name}
            onChange={(e) =>
              update(
                Object.fromEntries(
                  Object.entries(properties).map(([key, item]) => [
                    key === name ? e.target.value : key,
                    item,
                  ]),
                ),
                required.map((key) => (key === name ? e.target.value : key)),
              )
            }
          />
          <div className="flex items-center gap-2">
            <select
              aria-label={`Output type ${index + 1}`}
              className={`${inputClass} min-w-0`}
              value={String(schema.type || "string")}
              onChange={(e) =>
                update({
                  ...properties,
                  [name]: {
                    type: e.target.value,
                    ...(e.target.value === "array"
                      ? { items: { type: "string" } }
                      : {}),
                  },
                })
              }
            >
              {[
                "string",
                "number",
                "integer",
                "boolean",
                "array",
                "object",
              ].map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-[10px]">
              <input
                type="checkbox"
                checked={required.includes(name)}
                onChange={(e) =>
                  update(
                    properties,
                    e.target.checked
                      ? [...required, name]
                      : required.filter((key) => key !== name),
                  )
                }
              />
              Required
            </label>
            <button
              aria-label={`Remove output field ${index + 1}`}
              onClick={() =>
                update(
                  Object.fromEntries(
                    Object.entries(properties).filter(([key]) => key !== name),
                  ),
                  required.filter((key) => key !== name),
                )
              }
            >
              ×
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="rounded border border-dashed px-2 py-1.5 text-xs"
        onClick={() => {
          const key = `field_${Object.keys(properties).length + 1}`;
          update({ ...properties, [key]: { type: "string" } }, [
            ...required,
            key,
          ]);
        }}
      >
        + Output field
      </button>
      <p className="text-[10px] text-muted-foreground">
        Nested schemas and enum values are available in advanced configuration.
      </p>
    </fieldset>
  );
}

function TypedValue({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const kind = Array.isArray(value)
    ? "list"
    : typeof value === "number"
      ? "number"
      : typeof value === "boolean"
        ? "boolean"
        : "text";
  return (
    <div className="space-y-2">
      <label className="block text-xs text-muted-foreground">
        Value type
        <select
          className={`${inputClass} mt-1.5`}
          value={kind}
          onChange={(e) =>
            onChange(
              e.target.value === "number"
                ? 0
                : e.target.value === "boolean"
                  ? true
                  : e.target.value === "list"
                    ? []
                    : "",
            )
          }
        >
          <option value="text">Text</option>
          <option value="number">Number</option>
          <option value="boolean">Boolean</option>
          <option value="list">Text list</option>
        </select>
      </label>
      {kind === "boolean" ? (
        <label className="flex gap-2 text-xs">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
          True
        </label>
      ) : (
        <input
          aria-label="Comparison value"
          className={inputClass}
          type={kind === "number" ? "number" : "text"}
          value={Array.isArray(value) ? value.join(", ") : String(value ?? "")}
          onChange={(e) =>
            onChange(
              kind === "number"
                ? e.target.valueAsNumber
                : kind === "list"
                  ? e.target.value
                      .split(",")
                      .map((v) => v.trim())
                      .filter(Boolean)
                  : e.target.value,
            )
          }
        />
      )}
    </div>
  );
}

function MappingFields({
  value,
  onChange,
  legend = "Field mapping · target → source path",
  targetLabel = "Target field",
  sourceLabel = "Source path",
  paths = [],
}: {
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  legend?: string;
  targetLabel?: string;
  sourceLabel?: string;
  paths?: string[];
}) {
  const listId = useId();
  const entries = Object.entries(value);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-xs text-muted-foreground">{legend}</legend>
      <datalist id={listId}>{paths.map((path) => <option key={path} value={path} />)}</datalist>
      {entries.map(([target, source], i) => (
        <div key={i} className="flex gap-1">
          <input
            aria-label={`${targetLabel} ${i + 1}`}
            className={`${inputClass} min-w-0`}
            value={target}
            onChange={(e) =>
              onChange(
                Object.fromEntries(
                  entries.map((pair, index) =>
                    index === i ? [e.target.value, source] : pair,
                  ),
                ),
              )
            }
          />
          <input
            aria-label={`${sourceLabel} ${i + 1}`}
            list={paths.length ? listId : undefined}
            className={`${inputClass} min-w-0`}
            value={source}
            onChange={(e) => onChange({ ...value, [target]: e.target.value })}
          />
          <button
            type="button"
            aria-label={`Remove mapping ${i + 1}`}
            onClick={() =>
              onChange(
                Object.fromEntries(entries.filter((_, index) => index !== i)),
              )
            }
            className="px-1 text-muted-foreground"
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="rounded-lg border border-dashed px-3 py-2 text-xs"
        onClick={() =>
          onChange({ ...value, [`field_${entries.length + 1}`]: "" })
        }
      >
        + Add mapping
      </button>
    </fieldset>
  );
}

function ObjectField({label,value,save}:{label:string;value:unknown;save:(v:object)=>void}){
 const [invalid,setInvalid]=useState(false);
 return <label className="block text-xs">{label}
 <textarea className={inputClass+" font-mono"} rows={4} defaultValue={JSON.stringify(value??{},null,2)} onChange={e=>{
 try{const parsed=JSON.parse(e.target.value);if(!parsed||Array.isArray(parsed)||typeof parsed!=="object")throw Error();save(parsed);setInvalid(false)}catch{setInvalid(true)}
 }}/>
 {invalid&&<span role="alert">Invalid JSON object. Last valid value retained.</span>}</label>
}
