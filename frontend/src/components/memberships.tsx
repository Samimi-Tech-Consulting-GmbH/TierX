"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { workflowRequest } from "@/lib/workflows";
import { clusterName } from "./investigation-list";
type Group = Parameters<typeof clusterName>[0] & { manual?: boolean };
export function Memberships({
  tenant,
  alert,
  base,
}: {
  tenant: string;
  alert: string;
  base: string;
}) {
  const [rows, setRows] = useState<Group[]>([]),
    [error, setError] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    workflowRequest<{ items: Group[] }>(
      "/tenants/" +
        encodeURIComponent(tenant) +
        "/alerts/" +
        encodeURIComponent(alert) +
        "/memberships",
      "GET",
      undefined,
      ctrl.signal,
    )
      .then((p) => setRows(p.items))
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [tenant, alert]);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <strong>Clusters</strong>
      {error
        ? "Could not load memberships"
        : rows.length === 0
          ? "None"
          : rows.map((r) => (
              <Link
                className="rounded-full border px-3 py-1 hover:border-primary"
                key={r.cluster_id}
                href={base + "/" + encodeURIComponent(r.cluster_id)}
              >
                {clusterName(r)} · {r.manual ? "Manual" : "Automatic"}
              </Link>
            ))}
    </div>
  );
}
