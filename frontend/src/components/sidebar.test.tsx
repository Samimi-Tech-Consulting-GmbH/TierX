import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
describe("Execution navigation selection", () => {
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
  it("shows product information in Settings for every role", () => {
    state.role = "TENANT_VIEWER";
    render(<Sidebar />);
    fireEvent.click(screen.getByText("Settings"));
    expect(screen.getByText("About TierX")).toBeVisible();
    expect(screen.queryByText("Users")).toBeNull();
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
