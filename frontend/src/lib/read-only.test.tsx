import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ReadOnlyProvider,
  isReadOnlyRole,
  readOnlyMayOpen,
  useReadOnly,
} from "./read-only";

function Probe() {
  return <p>{useReadOnly() ? "read-only" : "can write"}</p>;
}

describe("read-only role", () => {
  it("treats only TENANT_VIEWER as read-only", () => {
    expect(isReadOnlyRole("TENANT_VIEWER")).toBe(true);
    for (const role of ["TENANT_OPERATOR", "TENANT_ADMIN", "PLATFORM_ADMIN", null, undefined])
      expect(isReadOnlyRole(role)).toBe(false);
  });

  it("opens only alert and cluster pages of the own tenant", () => {
    for (const path of [
      "/dashboard/one/alerts",
      "/dashboard/one/alerts/list",
      "/dashboard/one/alerts/recent",
      "/dashboard/one/alerts/alert-1",
      "/dashboard/one/clusters",
      "/dashboard/one/clusters/cluster-1",
      "/preferences",
      "/onboarding",
    ])
      expect(readOnlyMayOpen(path, "one"), path).toBe(true);
    for (const path of [
      "/dashboard/one",
      "/dashboard/one/alerts/dead-letters",
      "/dashboard/one/alerts/dead-letters/d1",
      "/dashboard/one/debug",
      "/dashboard/one/debug/runs/r1",
      "/dashboard/one/playbooks",
      "/dashboard/one/schema-registry",
      "/dashboard/one/knowledge-base",
      "/dashboard/one/settings",
      "/dashboard/two/alerts",
      "/dashboard/admin",
      "/users",
      "/account/security",
    ])
      expect(readOnlyMayOpen(path, "one"), path).toBe(false);
    expect(readOnlyMayOpen("/dashboard//alerts", "")).toBe(false);
  });

  it("defaults to writable outside the provider and follows the role inside", () => {
    const { unmount } = render(<Probe />);
    expect(screen.getByText("can write")).toBeInTheDocument();
    unmount();
    render(
      <ReadOnlyProvider role="TENANT_VIEWER">
        <Probe />
      </ReadOnlyProvider>,
    );
    expect(screen.getByText("read-only")).toBeInTheDocument();
  });
});
