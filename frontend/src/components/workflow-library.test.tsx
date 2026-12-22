import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { ResourceLibrary, TenantSelection } from "./workflow-library";
import { listTenantPage } from "@/lib/api";
vi.mock("@/lib/api", () => ({ listTenantPage: vi.fn() }));
const identity = vi.hoisted(() => ({ user: { user_id: "one", role: "PLATFORM_ADMIN" } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => identity }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  identity.user.user_id = "one";
});
describe("Workflow library experience", () => {
  it("searches names and descriptions and opens a definition without an editor shell", () => {
    const open = vi.fn(),
      create = vi.fn();
    render(
      <ResourceLibrary
        library="agent"
        title="Agents"
        description="Investigators"
        createLabel="Create agent"
        onCreate={create}
        items={[
          {
            id: "one",
            name: "Endpoint investigator",
            description: "Check process evidence",
            metadata: "Local model",
            status: "Published",
            version: 2,
            publishedAt: "2026-03-10T12:30:00Z",
            onOpen: open,
          },
          {
            id: "two",
            name: "Network investigator",
            description: "Network evidence",
            metadata: "Local model",
            status: "Draft",
            onOpen: open,
          },
        ]}
      />,
    );
    expect(screen.getByRole("table", { name: "Agents" })).toBeVisible();
    expect(screen.getByText("Published")).toHaveClass("bg-success-container");
    expect(screen.getByText("v2")).toBeInTheDocument();
    expect(screen.getByText("Last published")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Search agents" }), {
      target: { value: "process" },
    });
    expect(
      screen.queryByRole("button", { name: "Network investigator" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Endpoint investigator/ }),
    );
    expect(open).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    expect(create).toHaveBeenCalledOnce();
  });
  it("distinguishes loading, no results and a failed lookup", () => {
    const props = {
      library: "playbook" as const,
      title: "Playbooks",
      description: "Reusable flows",
      createLabel: "Create playbook",
      onCreate: vi.fn(),
      items: [],
    };
    const view = render(<ResourceLibrary {...props} loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    view.rerender(<ResourceLibrary {...props} error="Could not load" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    expect(
      screen.getByText(/The library could not be loaded/),
    ).toBeInTheDocument();
  });
  it("remembers Grid per library and account, and restores the default when switched back", () => {
    const props = {
      library: "playbook" as const,
      title: "Playbooks",
      description: "Reusable flows",
      createLabel: "Create playbook",
      onCreate: vi.fn(),
      items: [{ id: "one", name: "Triage", description: "", metadata: "3 steps", status: "Draft", onOpen: vi.fn() }],
    };
    const first = render(<ResourceLibrary {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Grid" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Triage" })).toBeVisible();
    first.unmount();
    const second = render(<ResourceLibrary {...props} />);
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true");
    second.rerender(<ResourceLibrary {...props} library="workflow" />);
    expect(screen.getByRole("table")).toBeVisible();
    identity.user.user_id = "two";
    second.rerender(<ResourceLibrary {...props} />);
    expect(screen.getByRole("table")).toBeVisible();
    identity.user.user_id = "one";
    second.rerender(<ResourceLibrary {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table")).toBeVisible();
    expect(localStorage.length).toBe(0);
  });
  it("selects tenant names and uses server pagination", async () => {
    vi.mocked(listTenantPage).mockResolvedValue({
      items: [
        { tenant_id: "tenant-a", name: "alpha", display_name: "Alpha SOC" },
      ],
      total: 30,
      skip: 0,
      limit: 25,
    } as Awaited<ReturnType<typeof listTenantPage>>);
    const change = vi.fn();
    render(<TenantSelection value={[]} onChange={change} multiple />);
    await screen.findByRole("option", { name: "Alpha SOC" });
    fireEvent.change(screen.getByRole("combobox", { name: "Tenant access" }), {
      target: { value: "tenant-a" },
    });
    expect(change).toHaveBeenCalledWith(["tenant-a"]);
    fireEvent.click(screen.getByRole("button", { name: "Next tenants" }));
    await waitFor(() =>
      expect(listTenantPage).toHaveBeenLastCalledWith({
        search: undefined,
        skip: 25,
        limit: 25,
      }),
    );
  });
});
