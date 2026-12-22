import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  WorkflowStudio,
  WorkflowCanvas,
  SubflowPanel,
  subflowReferences,
  isFlowGraph,
  describeDraftIssue,
} from "./workflow-studio";
import { NodeGallery, NodeFields } from "./workflow-node-kit";
import { ReactFlow } from "@xyflow/react";
import * as workflows from "@/lib/workflows";
import * as api from "@/lib/api";
import type { FlowGraph } from "@/lib/workflows";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const auth = vi.hoisted(() => ({ user: null as { role: string } | null }));
vi.mock("@/lib/auth", () => ({ useAuth: () => auth }));
vi.mock("@xyflow/react", async () => ({
  ...(await vi.importActual<typeof import("@xyflow/react")>("@xyflow/react")),
  ReactFlow: vi.fn(() => null),
  Background: () => null,
  Controls: () => null,
  Handle: () => null,
}));
const graph: FlowGraph = {
  format_version: "2.0",
  nodes: [
    { id: "entry", type: "entry", config: {} },
    { id: "done", type: "complete", config: {} },
  ],
  edges: [],
};
it("explains a missing prerequisite using canvas labels and the affected connection", () => {
  const draft: FlowGraph = {
    ...graph,
    nodes: [...graph.nodes, { id: "fingerprint-123", type: "fingerprint", config: {} }],
    edges: [{ id: "a", source: "entry", target: "fingerprint-123" }],
  };
  const issue = "Missing required upstream stage for fingerprint-123";
  expect(describeDraftIssue(issue, draft)).toContain("Click + on the line from “Alert entry” to “Deduplicate” and choose Normalize.");
  draft.nodes[2].label = "Find repeats";
  draft.edges.push({ id: "b", source: "other", target: "fingerprint-123" });
  expect(describeDraftIssue(issue, draft)).toContain("Add Normalize on every path leading to “Find repeats”");
  expect(describeDraftIssue("Unreachable nodes", draft)).toBe("Unreachable nodes");
});
it("draws the complete Jira fixture on the workflow canvas", () => {
  const example = JSON.parse(readFileSync(resolve(process.cwd(), "../examples/jira-workflow/multi-playbook.json"), "utf8"));
  const graph = example.workflow.configuration as FlowGraph;
  expect(isFlowGraph(graph)).toBe(true);
  render(<WorkflowCanvas graph={graph} />);
  const canvas = vi.mocked(ReactFlow).mock.calls.at(-1)![0];
  expect(canvas.nodes?.map((node) => node.id)).toEqual([
    "entry", "validate", "mapping", "dedup", "correlate", "route", "report",
    "persist", "notify", "done",
  ]);
  expect(canvas.edges?.map(({ source, target }) => [source, target])).toEqual(
    graph.nodes.slice(1).map(({ id }, index) => [graph.nodes[index].id, id]),
  );
  expect(graph.nodes.find(({ id }) => id === "route")?.config.max_selected).toBe(2);
});

it("switches the top-level entry to Jira raw input atomically", () => {
  const change = vi.fn();
  render(<NodeFields node={graph.nodes[0]} value={{ trigger: "rest" }} profiles={[]} onChange={change} workflowEntry />);
  fireEvent.change(screen.getByLabelText("Entry trigger"), { target: { value: "jira" } });
  expect(change).toHaveBeenCalledWith({ trigger: "jira", input_mode: "raw" });
});
it("labels providers and disables models that cannot serve a tool-using agent", () => {
  const profiles = [
    { profile_code: "reader", model: "local-reader", provider: "ollama", tested: true, tool_mode: "disabled" },
    { profile_code: "specialist", model: "specialist-model", provider: "anthropic", tested: true, tool_mode: "native", tenant_ids: ["a"] },
    { profile_code: "test-needed", model: "candidate", provider: "vllm", tested: false },
    { profile_code: "elsewhere", model: "other", provider: "openai", tested: true, tool_mode: "native", tenant_ids: ["b"] },
  ];
  const change = vi.fn();
  render(<NodeFields node={{id: "agent", type: "llm_tools", config: {}}} value={{}}
    onChange={change} profiles={profiles} tenantIds={["a"]} />);
  expect(screen.getByRole("option", {name: /Ollama.*Analysis only/})).toBeDisabled();
  expect(screen.getByRole("option", {name: /vLLM.*Needs test/})).toBeDisabled();
  expect(screen.getByRole("option", {name: /OpenAI.*Not granted/})).toBeDisabled();
  expect(screen.getByRole("option", {name: /Anthropic.*Native tools/})).toBeEnabled();
  fireEvent.change(screen.getByLabelText("LLM profile"), {target: {value: "specialist"}});
  expect(change).toHaveBeenCalledWith({profile_code: "specialist"});
});
afterEach(() => {
  cleanup();
  auth.user = null;
  vi.restoreAllMocks();
});
describe("Graph JSON import", () => {
  it("resolves selector fallback, mappings and model candidates without losing their roles", () => {
    expect(
      subflowReferences({
        id: "pick",
        type: "playbook_selector",
        config: {
          mode: "model",
          fallback: "generic",
          mappings: { malware: "endpoint" },
          candidates: ["network", "endpoint"],
        },
      }),
    ).toEqual([
      { kind: "playbook", code: "generic", role: "Fallback" },
      { kind: "playbook", code: "endpoint", role: "Static: malware" },
      { kind: "playbook", code: "network", role: "Model candidate" },
      { kind: "playbook", code: "endpoint", role: "Model candidate" },
    ]);
  });
  it("previews selector child graphs and opens them through the nested editor callback", () => {
    const open = vi.fn(),
      child = {
        kind: "playbook" as const,
        code: "generic",
        name: "Generic investigation",
        description: "",
        enabled: true,
        tenant_ids: ["one"],
        configuration: graph as unknown as Record<string, unknown>,
        draft_version: 1,
        active_revision: 2,
      };
    render(
      <SubflowPanel
        node={{
          id: "pick",
          type: "playbook_selector",
          config: { fallback: "generic", mappings: { malware: "generic" } },
        }}
        definitions={[child]}
        onOpen={open}
      />,
    );
    expect(screen.getAllByText("Generic investigation")).toHaveLength(1);
    expect(screen.getByText(/Fallback · Static: malware/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview subflow" }));
    expect(screen.getByLabelText("Workflow canvas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open playbook" }));
    expect(open).toHaveBeenCalledWith(child);
  });
  it("restores the icon palette and searches modern node types", () => {
    const add = vi.fn();
    render(
      <NodeGallery
        onClose={vi.fn()}
        catalog={[
          "entry",
          "playbook_selector",
          "kb_semantic",
          "persist_analysis",
        ]}
        hasEntry
        onAdd={add}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Add Alert entry" }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Search nodes"), {
      target: { value: "playbook" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add Playbook router" }),
    );
    expect(add).toHaveBeenCalledWith("playbook_selector");
    expect(
      screen.queryByRole("button", { name: "Add Save analysis" }),
    ).not.toBeInTheDocument();
  });
  it("uses the playbook registry in structured selector settings", () => {
    const change = vi.fn();
    render(
      <NodeFields
        node={{ id: "pick", type: "playbook_selector", config: {} }}
        value={{ mode: "static" }}
        profiles={[]}
        definitions={[
          {
            kind: "playbook",
            code: "generic",
            name: "Generic investigation",
            active_revision: 1,
            enabled: true,
          },
        ]}
        onChange={change}
      />,
    );
    fireEvent.change(screen.getByLabelText("Fallback playbook"), {
      target: { value: "generic" },
    });
    expect(change).toHaveBeenCalledWith({
      mode: "static",
      fallback: "generic",
    });
  });
  it("offers all router modes and hides static mappings in LLM-only mode", () => {
    const change = vi.fn();
    render(
      <NodeFields
        node={{ id: "pick", type: "playbook_selector", config: {} }}
        value={{ mode: "model_only", mappings: { malware: "static" } }}
        profiles={[{ profile_code: "local", model: "example" }]}
        definitions={[
          {
            kind: "playbook",
            code: "generic",
            name: "Generic investigation",
            active_revision: 1,
            enabled: true,
          },
          { kind: "playbook", code: "draft", name: "Unpublished draft" },
          {
            kind: "playbook",
            code: "disabled",
            name: "Disabled playbook",
            active_revision: 1,
            enabled: false,
          },
        ]}
        onChange={change}
      />,
    );
    expect(
      screen.getByRole("option", { name: "Static only" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Static then LLM selector" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "LLM selector only" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Static routing/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /LLM candidate playbooks/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /LLM candidate playbooks/ }),
    );
    expect(
      screen.getByRole("checkbox", { name: /Generic investigation/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", {
        name: /Unpublished draft|Disabled playbook/,
      }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Routing model profile"), {
      target: { value: "local" },
    });
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "model_only", profile_code: "local" }),
    );
  });
  it("shows an unavailable fallback and excludes drafts from new choices", () => {
    render(
      <NodeFields
        node={{ id: "pick", type: "playbook_selector", config: {} }}
        value={{ mode: "static", fallback: "old" }}
        profiles={[]}
        definitions={[
          { kind: "playbook", code: "draft", name: "Draft" },
          {
            kind: "playbook",
            code: "ready",
            name: "Ready",
            active_revision: 1,
            enabled: true,
          },
        ]}
        onChange={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("option", { name: "Unavailable playbook · old" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("option", { name: "Draft" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Ready" })).toBeInTheDocument();
  });
  it("retains measurements during dragging without writing them to the draft", () => {
    const change = vi.fn();
    const view = render(<WorkflowCanvas graph={graph} onChange={change} />);
    const props = vi.mocked(ReactFlow).mock.calls.at(-1)![0];
    act(() => props.onNodesChange?.([
      {
        id: "entry",
        type: "dimensions",
        dimensions: { width: 180, height: 90 },
      },
      { id: "done", type: "dimensions", dimensions: { width: 180, height: 100 } },
    ]));
    props.onNodesChange?.([{ id: "entry", type: "select", selected: true }]);
    expect(change).not.toHaveBeenCalled();
    for (const x of [50, 55, 60]) {
      vi.mocked(ReactFlow).mock.calls.at(-1)![0].onNodesChange?.([
        { id: "entry", type: "position", position: { x, y: 40 }, dragging: true },
      ]);
      const updated = change.mock.calls.at(-1)![0];
      expect(updated.nodes[0].position).toEqual({ x, y: 40 });
      expect(updated.nodes[0]).not.toHaveProperty("measured");
      view.rerender(<WorkflowCanvas graph={updated} onChange={change} />);
      expect(vi.mocked(ReactFlow).mock.calls.at(-1)![0].nodes?.map(n => n.measured)).toEqual([
        { width: 180, height: 90 }, { width: 180, height: 100 },
      ]);
    }
  });
  it("opens the dedicated playbook library instead of an empty workflow screen", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const request = vi
      .spyOn(workflows, "workflowRequest")
      .mockResolvedValue({ items: [], node_types: [], templates: [] });
    render(<WorkflowStudio initialKind="playbook" />);
    expect(
      await screen.findByRole("button", { name: "Create playbook" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Playbooks" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Workflow Studio")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Execution history" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workflow canvas")).not.toBeInTheDocument();
    request.mockRestore();
    auth.user = null;
  });
  it("requires a confirmed save to switch editors and retains rejected code", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const row = {kind: "workflow", code: "demo", name: "Demo", description: "",
      enabled: true, tenant_ids: ["one"], draft_version: 1, configuration: graph};
    const request = vi.spyOn(workflows, "workflowRequest").mockImplementation(async path =>
      (path === "/admin/workflow-definitions" ? {items:[row], node_types:[], templates:[]} : {items:[]}) as never);
    render(<WorkflowStudio />);
    const button = (name: string) => screen.getByRole("button", {name});
    const edit = (value: string) => fireEvent.change(screen.getByLabelText("Graph JSON"), {target:{value}});
    fireEvent.click(await screen.findByRole("button", {name:/Demo/}));
    fireEvent.click(button("Code Editor"));
    expect(screen.getByLabelText("Graph JSON")).toHaveValue(JSON.stringify(graph, null, 2));
    edit("{");
    expect(button("Save draft")).toBeDisabled();
    expect(button("Test run")).toBeDisabled();
    fireEvent.click(button("Flow Editor"));
    expect(screen.getByText(/Fix the graph JSON before saving/)).toBeVisible();
    expect(screen.queryByText("Save and switch")).not.toBeInTheDocument();
    fireEvent.click(button("Keep editing"));
    expect(screen.getByLabelText("Graph JSON")).toHaveValue("{");
    const updated = {...graph, nodes:[graph.nodes[0]]};
    edit(JSON.stringify(updated));
    fireEvent.click(button("Flow Editor"));
    expect(screen.getByLabelText("Graph JSON")).toBeVisible();
    request.mockRejectedValueOnce(new Error("Conflict"));
    fireEvent.click(button("Save and switch"));
    expect(await screen.findByText("Draft not saved.")).toBeVisible();
    expect(screen.getByLabelText("Graph JSON")).toHaveValue(JSON.stringify(updated));
    request.mockResolvedValueOnce({...row,configuration:updated,draft_version:2});
    fireEvent.click(button("Flow Editor"));
    fireEvent.click(button("Save and switch"));
    await screen.findByText(/Draft saved/);
    expect(request).toHaveBeenLastCalledWith("/admin/workflow-definitions/workflow/demo", "PUT",
      expect.objectContaining({configuration: updated, expected_version:1, allow_incomplete:true}));
    expect(screen.getByLabelText("Workflow canvas")).toBeVisible();
    expect(vi.mocked(ReactFlow).mock.calls.at(-1)![0].nodes).toHaveLength(1);
    fireEvent.click(button("Settings"));
    fireEvent.change(screen.getByLabelText("Name"), {target:{value:"Edited"}});
    fireEvent.click(button("Settings"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    for (const target of ["Flow Editor", "Code Editor", "Ingestion", "Executions", "Versions"]) {
      fireEvent.click(button(target));
      expect(screen.getByRole("dialog", {name:"Save draft before switching?"})).toBeVisible();
      expect(screen.getByText(`Save your changes to open ${target}. This won’t publish the draft.`)).toBeVisible();
      fireEvent.click(button("Keep editing"));
      expect(screen.getByLabelText("Name")).toHaveValue("Edited");
    }
    request.mockResolvedValueOnce({...row, name:"Edited", configuration:updated, draft_version:3});
    fireEvent.click(button("Ingestion"));
    fireEvent.click(button("Save and switch"));
    expect(await screen.findByText("Connect an alert source")).toBeVisible();
  });
  it("loads executions and versions on entry and cancels stale requests", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const row = {kind: "workflow", code: "demo", name: "Demo", description: "",
      enabled: true, tenant_ids: ["one"], draft_version: 1, configuration: graph};
    let runs = 0;
    let pending: AbortSignal | undefined;
    vi.spyOn(workflows, "workflowRequest").mockImplementation(async (path, method, body, signal) => {
      if (path === "/tenants/one/runs") {
        if (++runs === 1) {
          pending = signal;
          return new Promise<never>(() => {});
        }
        return {items: [{definition_ref:"workflow:demo@1", run_id:"run", alert_id:"Test alert",
          state:"DONE", created_at:"2026-03-10T12:30:00Z"}]} as never;
      }
      if (path.endsWith("/demo/revisions")) return {items:[{...row, revision:3}]} as never;
      return (path === "/admin/workflow-definitions" ? {items:[row], node_types:[], templates:[]} : {items:[]}) as never;
    });
    render(<WorkflowStudio />);
    const click = (name:string) => fireEvent.click(screen.getByRole("button", {name}));
    fireEvent.click(await screen.findByRole("button", {name:/Demo/}));
    click("Executions");
    expect(screen.getByText("Loading executions")).toBeDisabled();
    click("Versions");
    expect(pending?.aborted).toBe(true);
    expect(await screen.findByText(/Version 3/)).toBeVisible();
    click("Executions");
    expect(await screen.findByText("Test alert")).toBeVisible();
    click("Refresh executions");
    expect(await screen.findByText("Test alert")).toBeVisible();
    expect(runs).toBe(3);
  });
  it("keeps the publication checklist inside the dismissible issues popover", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const row = {kind: "workflow", code: "demo", name: "Imported demo", description: "",
      enabled: true, tenant_ids: ["one"], draft_version: 1, configuration: graph,
      provenance: {publish_order: [{kind: "workflow", code: "demo"}]}};
    vi.spyOn(workflows, "workflowRequest").mockImplementation(async path =>
      (path === "/admin/workflow-definitions" ? {items:[row], node_types:[], templates:[]} : {items:[]}) as never);
    render(<WorkflowStudio />);
    fireEvent.click(await screen.findByRole("button", {name:/Imported demo/}));
    expect(screen.queryByText("Publication checklist")).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", {name:/0 errors, 0 warnings, publication checklist/});
    fireEvent.click(trigger);
    expect(await screen.findByText("Publication checklist")).toBeVisible();
    expect(screen.getByRole("button", {name:"workflow: demo"})).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Close workflow issues"));
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));
  });
  it("opens a canvas without a permanent palette and protects unsaved changes", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const definition = {
      kind: "workflow",
      code: "triage",
      name: "Endpoint triage",
      description: "Investigate endpoints",
      tenant_ids: ["one"],
      enabled: true,
      configuration: graph,
      draft_version: 1,
      active_revision: 1,
      last_published_at: "2026-03-10T12:30:00Z",
    };
    vi.spyOn(workflows, "workflowRequest").mockImplementation(
      async (path) =>
        (path === "/admin/workflow-definitions"
          ? {
              items: [definition],
              node_types: ["entry", "validation"],
              templates: [],
            }
          : { items: [] }) as never,
    );
    render(<WorkflowStudio />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Endpoint triage/ }),
    );
    expect(screen.queryByLabelText("Node gallery")).not.toBeInTheDocument();
    expect(screen.queryByText("Investigate endpoints")).not.toBeInTheDocument();
    expect(screen.getByText("Published")).toHaveClass("bg-success-container");
    expect(screen.getByText("v1")).toBeVisible();
    expect(screen.getByText(/Last published:/).querySelector("time")).toHaveAttribute("datetime", definition.last_published_at);
    expect(screen.getByLabelText("Workflow canvas")).toHaveClass("h-full");
    fireEvent.click(screen.getByRole("button", { name: "Expand canvas" }));
    expect(
      screen.getByRole("dialog", { name: "Expanded workflow editor" }),
    ).toHaveClass("fixed", "inset-0");
    expect(screen.getByRole("button", { name: "Save draft" })).toBeVisible();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).not.toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    expect(screen.getByLabelText("Node gallery")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add step" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close step picker" }));
    expect(screen.queryByLabelText("Node gallery")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add step" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Changed triage" },
    });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Back to workflows" }));
    expect(
      screen.getByRole("heading", { name: "Changed triage" }),
    ).toBeInTheDocument();
  });
  it("creates a playbook draft from the library dialog and opens Flow Editor directly", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    vi.spyOn(api, "listTenantPage").mockResolvedValue({
      items: [{tenant_id:"one", name:"Pilot"}], total:1,
    } as never);
    const request = vi.spyOn(workflows, "workflowRequest").mockImplementation(async (_, method, body) =>
      (method === "PUT" ? {...body as object, kind:"playbook", code:"check-host", draft_version:1}
        : {items:[], node_types:[], templates:[]}) as never);
    render(<WorkflowStudio initialKind="playbook" />);
    fireEvent.click(await screen.findByRole("button", {name:"Create playbook"}));
    expect(await screen.findByRole("dialog", {name:"New playbook"})).toBeVisible();
    fireEvent.change(screen.getByLabelText("Name"), {target:{value:"Check host"}});
    expect(screen.getByLabelText(/Playbook code/)).toHaveValue("check-host");
    const submit = screen.getByRole("button", {name:"Create and open editor"});
    expect(submit).toBeDisabled();
    await screen.findByRole("option", {name:"Pilot"});
    fireEvent.change(screen.getByRole("combobox", {name:"Tenant access"}), {target:{value:"one"}});
    fireEvent.click(submit);
    expect(await screen.findByLabelText("Workflow canvas")).toBeVisible();
    expect(screen.getByRole("button", {name:"Flow Editor"})).toHaveAttribute("aria-current", "page");
    expect(request).toHaveBeenCalledWith("/admin/workflow-definitions/playbook/check-host", "PUT",
      expect.objectContaining({expected_version:0, tenant_ids:["one"],
        configuration:expect.objectContaining({input_capabilities:["normalization"]})}));
  });
  it("creates a saved workflow from the dialog and publishes edits with one confirmation", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    vi.spyOn(api, "listTenantPage").mockResolvedValue({
      items: [{ tenant_id: "one", name: "Pilot" }], total: 1,
    } as never);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const writes: string[] = [];
    let row: Record<string, unknown> | undefined;
    const request = vi.spyOn(workflows, "workflowRequest").mockImplementation(async (path, method, body) => {
      if (method === "PUT") {
        writes.push(path);
        const input = body as {expected_version: number};
        row = { ...input, code: "my-flow", kind: "workflow", draft_version: input.expected_version + 1 };
        return row as never;
      }
      if (method === "POST") {
        writes.push(path);
        return {revision: 1} as never;
      }
      return {items: row ? [row] : [], node_types: [], templates: []} as never;
    });
    render(<WorkflowStudio />);
    fireEvent.click(await screen.findByRole("button", {name: "Create workflow"}));
    expect(await screen.findByRole("dialog")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Name"), {target: {value: "My flow"}});
    const create = screen.getByRole("button", {name: "Create and open editor"});
    expect(create).toBeDisabled();
    await screen.findByRole("option", {name: "Pilot"});
    fireEvent.change(screen.getByRole("combobox", {name: "Tenant access"}), {target: {value: "one"}});
    fireEvent.click(create);
    expect(await screen.findByLabelText("Workflow canvas")).toBeVisible();
    expect(screen.getByRole("button", {name: "Publish"})).toBeEnabled();
    fireEvent.click(screen.getByRole("button", {name: "Settings"}));
    fireEvent.change(screen.getByLabelText("Name"), {target: {value: "Edited"}});
    request.mockRejectedValueOnce(new Error("Save conflict"));
    fireEvent.click(screen.getByRole("button", {name: "Save & publish"}));
    expect(await screen.findByText("Draft not saved.")).toBeVisible();
    expect(screen.getByText("Not saved")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Edited");
    expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
    expect(writes).toHaveLength(1);
    request.mockImplementationOnce(async (_path, _method, body) => {
      writes.push(_path);
      row = { ...row, ...(body as object), draft_version: 2 };
      return row as never;
    }).mockRejectedValueOnce(new Error("Missing dependency"));
    fireEvent.click(screen.getByRole("button", {name: "Save & publish"}));
    expect(await screen.findByText(/Publication failed.*Missing dependency/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name: "Publish"}));
    expect(await screen.findByText(/Published v1\./)).toBeVisible();
    const path = "/admin/workflow-definitions/workflow/my-flow";
    expect(writes).toEqual([path, path, path + "/publish?expected_version=2"]);
  });
  it("keeps step form and code in sync and blocks stale saves on invalid JSON", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const row = {kind: "workflow", code: "flow", name: "Original", description: "",
      tenant_ids: ["one"], enabled: true, configuration: graph, draft_version: 1};
    vi.spyOn(workflows, "workflowRequest").mockResolvedValue({
      items: [row], node_types: [], templates: [],
    });
    render(<WorkflowStudio />);
    fireEvent.click(await screen.findByRole("button", {name: /Original/}));
    const canvas = vi.mocked(ReactFlow).mock.calls.at(-1)![0];
    act(() => canvas.onNodeClick?.({} as never, canvas.nodes![0]));
    const mode = (name:string) => screen.getByRole("button", {name});
    fireEvent.change(screen.getByLabelText(/Entry trigger/), {target:{value:"manual"}});
    expect(mode("Form editor")).toHaveAttribute("aria-pressed", "true");
    expect(mode("Form editor")).toHaveAttribute("title", "Form editor");
    expect(mode("JSON editor")).toHaveAttribute("title", "JSON editor");
    fireEvent.click(mode("JSON editor"));
    expect(mode("JSON editor")).toHaveAttribute("aria-pressed", "true");
    const editor = screen.getByLabelText("Node configuration");
    expect(JSON.parse((editor as HTMLTextAreaElement).value).trigger).toBe("manual");
    fireEvent.change(editor, {target:{value:'{"trigger":"rest"}'}});
    fireEvent.change(editor, {target:{value:"["}});
    expect(mode("Save draft")).toBeDisabled();
    expect(mode("Save & publish")).toBeDisabled();
    expect(mode("Test run")).toBeDisabled();
    expect(mode("Form editor")).toBeDisabled();
    fireEvent.click(mode("Restore last valid JSON"));
    fireEvent.click(mode("Form editor"));
    expect(screen.getByLabelText(/Entry trigger/)).toHaveValue("rest");
    expect(mode("Save draft")).toBeEnabled();
  });
  it("removes old success feedback and preserves changes on rejected Save draft", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    const row = {kind: "workflow", code: "flow", name: "Original", description: "",
      tenant_ids: ["one"], enabled: true, configuration: graph, draft_version: 1};
    const request = vi.spyOn(workflows, "workflowRequest").mockResolvedValue({
      items: [row], node_types: [], templates: [],
    });
    render(<WorkflowStudio />);
    fireEvent.click(await screen.findByRole("button", {name: /Original/}));
    fireEvent.click(screen.getByRole("button", {name: "Settings"}));
    const edit = (value: string) => fireEvent.change(screen.getByLabelText("Name"), {target: {value}});
    const save = () => fireEvent.click(screen.getByRole("button", {name: "Save draft"}));
    edit("First");
    request.mockResolvedValueOnce({...row, name: "First", draft_version: 2});
    save();
    expect(await screen.findByText(/Draft saved/)).toBeVisible();
    edit("Second");
    expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
    request.mockRejectedValueOnce(new Error("Invalid configuration"));
    save();
    expect(await screen.findByText("Draft not saved.")).toBeVisible();
    expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Download graph JSON"})).toBeVisible();
    request.mockResolvedValueOnce({...row, draft_version: 3});
    save();
    expect(await screen.findByText(/server returned a different draft/)).toBeVisible();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", {name: "Back to workflows"}));
    expect(screen.getByLabelText("Name")).toHaveValue("Second");
    request.mockResolvedValueOnce({...row, name: "Second", draft_version: 3,
      draft_issues: ["Connect the success output.", "Missing entry."]});
    save();
    expect(await screen.findByText(/Fix before testing or publishing/)).toBeVisible();
    const counts = () => screen.getByRole("button", {name: "Workflow issues: 0 errors, 2 warnings"});
    expect(counts()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Missing entry.")).toBeVisible();
    const close = () => fireEvent.click(screen.getByLabelText("Close workflow issues"));
    close();
    await waitFor(() => expect(counts()).toHaveAttribute("aria-expanded", "false"));
    fireEvent.click(counts());
    expect(await screen.findByText(/Connect the success output/)).toBeVisible();
    close();
    fireEvent.click(screen.getByRole("button", {name: "Publish"}));
    expect(await screen.findByText(/Connect the success output/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name: "Back to workflows"}));
    fireEvent.click(screen.getByRole("button", {name: /Second/}));
    expect(screen.getByText("Unpublished draft")).toBeVisible();
    expect(counts()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", {name:"Settings"}));
    edit("Third");
    request.mockResolvedValueOnce({...row, name:"Third", draft_version:4,
      draft_issues:["Connect the success output.", "Missing entry."]});
    save();
    expect(await screen.findByText(/Existing warnings remain/)).toBeVisible();
    expect(counts()).toHaveAttribute("aria-expanded", "false");
  });
  it("synchronizes the agent buffer after save so publication can proceed", async () => {
    auth.user = { role: "PLATFORM_ADMIN" };
    let definition = {
      kind: "agent",
      code: "endpoint",
      name: "Endpoint specialist",
      description: "",
      tenant_ids: ["one"],
      enabled: true,
      configuration: {
        profile_code: "local",
        prompt: "Initial",
        tools: [],
        output_schema: { type: "object" },
      },
      draft_version: 1,
      active_revision: 1,
    };
    vi.spyOn(workflows, "workflowRequest").mockImplementation(
      async (path, method, body) => {
        if (method === "PUT") {
          definition = {
            ...definition,
            configuration: (
              body as { configuration: typeof definition.configuration }
            ).configuration,
            draft_version: 2,
          };
          return definition as never;
        }
        return (
          path === "/admin/workflow-definitions"
            ? { items: [definition], node_types: [], templates: [] }
            : { items: [] }
        ) as never;
      },
    );
    render(<WorkflowStudio initialKind="agent" />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Endpoint specialist/ }),
    );
    fireEvent.change(screen.getByLabelText("Agent configuration"), {target: {value: "{"}});
    fireEvent.click(screen.getByRole("button", {name:"Settings"}));
    expect(screen.getByRole("dialog")).toHaveTextContent("Fix the agent JSON before saving.");
    expect(screen.queryByText("Save and switch")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"Keep editing"}));
    fireEvent.change(screen.getByLabelText("Agent configuration"), {
      target: {
        value: JSON.stringify({
          ...definition.configuration,
          prompt: "Updated",
        }),
      },
    });
    expect(screen.getByRole("button", { name: "Save & publish" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled(),
    );
  });
});
