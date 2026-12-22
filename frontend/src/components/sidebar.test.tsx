import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./sidebar";
const state = vi.hoisted(() => ({
  logout: vi.fn(),
  setTheme: vi.fn(),
  path: "/dashboard/admin/debug/runs/one/run",
  role: "PLATFORM_ADMIN",
}));
vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "system", setTheme: state.setTheme }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      email: "pilot@example.com",
      user_id: "one",
      role: state.role,
      tenant_id: "one",
    },
    logout: state.logout,
  }),
}));
vi.mock("@/lib/selected-tenant", async (original) => ({
  ...(await original<typeof import("@/lib/selected-tenant")>()),
  useSelectedTenant: () => ({ selectedTenantId: "one" }),
}));
vi.mock("@/components/dashboard/tenant-switcher", () => ({
  TenantSwitcher: () => null,
}));
vi.mock("@/lib/use-platform-health", () => ({
  usePlatformHealth: () => ({ health: { status: "HEALTHY" } }),
}));
vi.mock("@/components/product-links", () => ({ ProductLinks: () => null }));
vi.mock("@/lib/use-latest-release", () => ({
  useLatestRelease: () => ({
    loading: false,
    release: {
      status: "AVAILABLE",
      latest_version: "0.2.1",
      release_url:
        "https://github.com/Samimi-Tech-Consulting-GmbH/TierX/releases/tag/v0.2.1",
    },
  }),
}));
describe("Execution navigation selection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it("shows the development build above the closed account menu", () => {
    vi.stubEnv("NEXT_PUBLIC_TIERX_RELEASE_VERSION", "development");
    vi.stubEnv("NEXT_PUBLIC_TIERX_BUILD_DESCRIPTION", "v0.2.0-12-gabcdef1");
    render(<Sidebar />);
    expect(screen.getByText("TierX v0.2.0 · Dev +12")).toBeVisible();
    expect(screen.getByRole("link", { name: /Update available/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Account: pilot/ }));
    expect(screen.getByText("pilot@example.com").parentElement).toHaveTextContent(
      "TierX v0.2.0 · Dev +12",
    );
  });
  it("does not label a development build as a published release", () => {
    vi.stubEnv("NEXT_PUBLIC_TIERX_RELEASE_VERSION", "development");
    vi.stubEnv("NEXT_PUBLIC_TIERX_BUILD_DESCRIPTION", "v0.2.1-3-gabcdef1");
    render(<Sidebar />);
    expect(screen.getByText("TierX v0.2.1 · Dev +3")).toBeVisible();
    expect(screen.queryByText(/Latest version|Update available|Check unavailable/)).toBeNull();
  });
  it("shows the running version and update link without opening the account menu", () => {
    vi.stubEnv("NEXT_PUBLIC_TIERX_RELEASE_VERSION", "v0.2.0");
    render(<Sidebar />);
    expect(
      screen.getByRole("button", { name: /Account: pilot/ }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("TierX v0.2.0")).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: /Update available. Latest release v0.2.1/,
      }),
    ).toBeVisible();
  });
  beforeEach(() => {
    state.role = "PLATFORM_ADMIN";
    state.path = "/dashboard/admin/debug/runs/one/run";
  });
  it("groups personal controls in the account disclosure", () => {
    render(<Sidebar />);
    const button = screen.getByRole("button", { name: /Account: pilot/ });
    fireEvent.click(button);
    expect(screen.getByText("pilot@example.com")).toBeVisible();
    expect(screen.getByText("Security & MFA")).toHaveAttribute(
      "href",
      "/account/security",
    );
    expect(screen.getByRole("group", { name: "Color theme" })).toBeVisible();
    expect(screen.getByTitle("System")).toHaveAttribute("aria-pressed", "true");
    for (const title of ["Light", "Dark", "System"]) {
      fireEvent.click(screen.getByTitle(title));
      expect(state.setTheme).toHaveBeenLastCalledWith(title.toLowerCase());
      expect(button).toHaveAttribute("aria-expanded", "true");
    }
    fireEvent.keyDown(button, { key: "Escape" });
    expect(button).toHaveFocus();
    expect(screen.queryByText("Sign out")).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByText("Sign out"));
    expect(state.logout).toHaveBeenCalledOnce();
  });
  it("shows flat administration and Tools & AI links and closes on navigation", () => {
    const navigate = vi.fn();
    render(<Sidebar onNavigate={navigate} />);
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Account: pilot/ }));
    expect(screen.getByText("Administration")).toBeVisible();
    expect(screen.getByText("Tools & AI")).toBeVisible();
    expect(screen.getByText("Tenant details")).toHaveAttribute(
      "href",
      "/dashboard/admin/tenants/one",
    );
    const models = screen.getByRole("link", { name: "Model profiles" });
    expect(models).toHaveAttribute(
      "href",
      "/dashboard/admin/settings/llm-profiles",
    );
    models.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(models);
    expect(navigate).toHaveBeenCalledOnce();
    expect(screen.queryByText("Sign out")).toBeNull();
  });
  it("limits tenant administrators to tenant settings and users", () => {
    state.role = "TENANT_ADMIN";
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: /Account: pilot/ }));
    expect(screen.getByText("Tenant settings")).toHaveAttribute(
      "href",
      "/dashboard/one/settings",
    );
    expect(screen.getByText("Users")).toBeVisible();
    expect(screen.queryByText("Platform settings")).toBeNull();
    expect(screen.queryByText("Tools & AI")).toBeNull();
  });
  it("keeps About available without empty admin sections for viewers", async () => {
    state.role = "TENANT_VIEWER";
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: /Account: pilot/ }));
    expect(screen.queryByText("Administration")).toBeNull();
    expect(screen.queryByText("Tools & AI")).toBeNull();
    expect(screen.queryByText("Users")).toBeNull();
    fireEvent.click(screen.getByText("About TierX"));
    expect(
      await screen.findByRole("dialog", { name: "About TierX" }),
    ).toBeVisible();
  });
  it("selects Debug, not Workflows, for an admin execution", () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Workflows" })).not.toHaveAttribute(
      "aria-current",
    );
  });
  it("keeps tenant execution bookmarks in Debug for platform admins", () => {
    state.path = "/dashboard/one/debug/runs/run";
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
  it("provides tenant operators their own Debug navigation without an admin route", () => {
    state.role = "TENANT_OPERATOR";
    state.path = "/dashboard/one/debug/runs/run";
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute(
      "href",
      "/dashboard/one/debug",
    );
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("link", { name: "Workflows" }),
    ).not.toBeInTheDocument();
  });
  it("shows tenant viewers only Alerts and Clusters", () => {
    state.role = "TENANT_VIEWER";
    state.path = "/dashboard/one/alerts";
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: /Read only/ }));
    expect(screen.queryByText("Security & MFA")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Read only/ }));
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Alerts", "Clusters"],
    );
    expect(screen.getByRole("link", { name: "Alerts" })).toHaveAttribute(
      "href",
      "/dashboard/one/alerts",
    );
  });
});
