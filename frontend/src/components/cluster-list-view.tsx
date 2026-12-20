"use client";
import { useSearchParams } from "next/navigation";
import { InvestigationList } from "./investigation-list";
import { ClusterDetailView } from "./cluster-detail-view";
export function activeClusterId(
  requestedId: string | null,
  visibleIds: string[],
): string | null {
  return requestedId ?? visibleIds[0] ?? null;
}

export function ClusterListView({
  tenantId,
  alertBase,
}: {
  tenantId: string | null;
  alertBase?: string;
  homeHref: string;
}) {
  const params = useSearchParams();
  const owner = tenantId || params.get("tenant");
  const requested = activeClusterId(params.get("cluster"), []);
  const base = alertBase?.replace(/\/alerts$/, "/clusters");
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-bold tracking-tight">Clusters</h1>
      <InvestigationList
        key={tenantId || "all"}
        kind="clusters"
        tenant={tenantId}
        base={base}
      />
      {requested && owner && (
        <ClusterDetailView
          key={requested}
          tenantId={owner}
          clusterId={requested}
          alertBase={
            alertBase || "/dashboard/admin/tenants/" + owner + "/alerts"
          }
        />
      )}
    </div>
  );
}
