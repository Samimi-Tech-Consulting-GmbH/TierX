import {
  fireEvent,
  cleanup,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { workflowRequest } from "@/lib/workflows";
import type { ClusterListItem, PlatformCluster } from "@/lib/types";
import { ClusterListView } from "./cluster-list-view";

vi.mock("@/lib/workflows", () => ({ workflowRequest: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The detail pane authenticates and fetches on its own; the list is what is
// under test here.
vi.mock("@/components/cluster-detail-view", () => ({
  ClusterDetailView: ({
    tenantId,
    clusterId,
  }: {
    tenantId: string;
    clusterId: string;
  }) => <div data-testid="detail">{`${tenantId}/${clusterId}`}</div>,
}));

// Only the fields the list card reads; the analysis summary is a large shape
// the list never renders past its headline.
const cluster = {
  cluster_id: "cluster-1",
  status: "OPEN",
  alert_count: 3,
  severity: { max: "critical" },
  at: "2026-08-01T00:00:00Z",
  first_seen: "2026-08-01T00:00:00Z",
  last_seen: "2026-08-02T00:00:00Z",
  is_open_for_grouping: true,
  summary: { headline: "Brute force against SSH" },
  analyzed_version: 1,
  requested_analysis_version: 1,
  created_at: "2026-08-01T00:00:00Z",
} as unknown as ClusterListItem;

const ownedCluster = {
  ...cluster,
  tenant_id: "t-9",
  tenant_name: "Demo Tenant",
} as PlatformCluster;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ClusterListView across tenants", () => {
  it("lists through the platform endpoint and opens the row's tenant", async () => {
    vi.mocked(workflowRequest).mockResolvedValue({
      items: [
        ownedCluster,
        {
          ...ownedCluster,
          tenant_id: "other",
          tenant_name: "Another",
          cluster_id: "other",
        },
      ],
      total: 1,
      skip: 0,
      limit: 25,
    });

    const { container } = render(
      <ClusterListView tenantId={null} homeHref="/dashboard/admin" />,
    );
    const view = within(container);

    await waitFor(() => expect(workflowRequest).toHaveBeenCalled());
    expect(vi.mocked(workflowRequest).mock.calls[0][0]).toContain("/_all/");

    fireEvent.click(view.getByLabelText("Select cluster-1"));
    expect(view.getByLabelText("Select other")).toBeDisabled();
    expect(view.getByText(/Send to workflow/)).toBeVisible();
    expect(view.getByText("Demo Tenant")).toBeVisible();
    expect(view.getAllByRole("link")[0].getAttribute("href")).toContain(
      "/t-9/clusters/cluster-1",
    );
  });

  it("sends no time filter across tenants, because the endpoint has none", async () => {
    vi.mocked(workflowRequest).mockResolvedValue({
      items: [ownedCluster],
      total: 1,
      skip: 0,
      limit: 25,
    });

    render(<ClusterListView tenantId={null} homeHref="/dashboard/admin" />);

    await waitFor(() => expect(workflowRequest).toHaveBeenCalled());
    expect(vi.mocked(workflowRequest).mock.calls[0][0]).not.toHaveProperty(
      "created_after",
    );
  });

  it("keeps using the tenant endpoint when scoped to one tenant", async () => {
    vi.mocked(workflowRequest).mockResolvedValue({
      items: [cluster],
      total: 1,
    });

    render(
      <ClusterListView
        tenantId="t-1"
        homeHref="/dashboard/admin"
        alertBase="/dashboard/admin/tenants/t-1/alerts"
      />,
    );

    await waitFor(() => expect(workflowRequest).toHaveBeenCalled());

    expect(vi.mocked(workflowRequest).mock.calls[0][0]).toContain("/t-1/");
  });
});
