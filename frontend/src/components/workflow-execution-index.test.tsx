import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkflowExecutionIndex } from "./workflow-execution-index";
import { listWorkflowDebugExecutions } from "@/lib/api";
import { workflowRequest } from "@/lib/workflows";
vi.mock("@/lib/api", () => ({ listWorkflowDebugExecutions: vi.fn() }));
vi.mock("@/lib/workflows", () => ({ workflowRequest: vi.fn() }));
const page = { items: [{ run_id: "root", alert_id: "alert", tenant_id: "one", tenant_name: "One", state: "SUCCEEDED", definition_ref: "workflow:triage@3" }], total: 26, skip: 0, limit: 25 };
describe("workflow Debug index", () => {
  beforeEach(() => { vi.mocked(listWorkflowDebugExecutions).mockReset().mockResolvedValue(page); });
  it("lists real roots across tenants and links to canonical Debug", async () => {
    render(<WorkflowExecutionIndex platformAdmin />);
    expect(await screen.findByRole("link", { name: "alert" })).toHaveAttribute("href", "/dashboard/admin/debug/runs/one/root");
    expect(listWorkflowDebugExecutions).toHaveBeenCalledWith("skip=0&limit=25", expect.any(AbortSignal));
    expect(screen.getByText("workflow:triage@3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Historical/ })).toHaveAttribute("href", "/dashboard/admin/debug/history");
    expect(workflowRequest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(listWorkflowDebugExecutions).toHaveBeenLastCalledWith("skip=25&limit=25", expect.any(AbortSignal)));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "FAILED" } });
    await waitFor(() => expect(listWorkflowDebugExecutions).toHaveBeenLastCalledWith("skip=0&limit=25&state=FAILED", expect.any(AbortSignal)));
  });
  it("scopes the admin API and debounces literal search", async () => {
    render(<WorkflowExecutionIndex platformAdmin tenantId="one" />);
    await screen.findByRole("link", { name: "alert" });
    fireEvent.change(screen.getByLabelText("Search alerts, runs or workflows"), { target: { value: "a.*" } });
    await waitFor(() => expect(listWorkflowDebugExecutions).toHaveBeenLastCalledWith("skip=0&limit=25&tenant_id=one&q=a.*", expect.any(AbortSignal)));
  });
  it("shows actual start time first and status with release last without displaying the hash", async () => {
    const sha = "de589135903e73ffb02c228b5de999e4018d5611";
    const started = "2026-12-09T10:00:02Z";
    vi.mocked(listWorkflowDebugExecutions).mockResolvedValue({
      ...page,
      items: [
        { ...page.items[0], started_at: started, created_at: "2026-12-09T10:00:01Z", release_version: "0.2.28", release_sha: sha },
        { ...page.items[0], run_id: "queued", alert_id: "queue-alert", state: "PENDING", created_at: "2026-12-09T10:00:03Z", started_at: null },
        { ...page.items[0], run_id: "active", state: "RUNNING", started_at: started },
        { ...page.items[0], run_id: "error", state: "FAILED" },
      ],
    });
    render(<WorkflowExecutionIndex platformAdmin />);
    const table = await screen.findByRole("table");
    const headings = within(table).getAllByRole("columnheader");
    expect(headings.map(heading => heading.textContent)).toEqual([
      "Started", "Alert / execution", "Tenant", "Workflow version", "Status",
    ]);
    const [, completed, queued] = within(table).getAllByRole("row");
    const cells = within(completed).getAllByRole("cell");
    expect(cells[0].querySelector("time")).toHaveAttribute("datetime", started);
    expect(within(queued).getAllByRole("cell")[0]).toHaveTextContent("—");
    const status = cells.at(-1)!;
    expect(within(status).getByText("Completed")).toHaveClass("bg-success-container");
    expect(within(table).getByText("In progress")).toHaveClass("bg-warning-container");
    expect(within(table).getByText("Failed")).toHaveClass("bg-danger-container");
    expect(screen.queryByText(sha)).not.toBeInTheDocument();
    expect(screen.queryByText(sha.slice(0, 12))).not.toBeInTheDocument();
    const version = within(status).getByRole("button", { name: "0.2.28" });
    act(() => version.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(sha);
    act(() => version.blur());
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    fireEvent.mouseEnter(version);
    fireEvent.mouseMove(version);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(sha);
  });
  it("never displays an error as no executions", async () => {
    vi.mocked(listWorkflowDebugExecutions).mockRejectedValue(new Error("unavailable"));
    render(<WorkflowExecutionIndex platformAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText(/No recorded/)).not.toBeInTheDocument();
  });
  it("aborts and hides old scope data immediately", async () => {
    const { rerender } = render(<WorkflowExecutionIndex platformAdmin tenantId="one" />);
    await screen.findByRole("link", { name: "alert" });
    const signal = vi.mocked(listWorkflowDebugExecutions).mock.calls[0][1];
    vi.mocked(listWorkflowDebugExecutions).mockImplementation(() => new Promise(() => {}));
    rerender(<WorkflowExecutionIndex platformAdmin tenantId="two" />);
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("link", { name: "alert" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });
});
