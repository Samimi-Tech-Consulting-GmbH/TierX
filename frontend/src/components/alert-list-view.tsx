"use client";
import type { TenantScope } from "@/lib/tenant-scope";
import { InvestigationList } from "./investigation-list";
export function AlertListView({
  tenantId,
  detailBase,
}: {
  tenantId: string;
  detailBase: string;
  scope?: TenantScope;
}) {
  return (
    <InvestigationList
      key={tenantId}
      kind="alerts"
      tenant={tenantId}
      base={detailBase}
    />
  );
}
