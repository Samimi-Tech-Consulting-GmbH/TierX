"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getPlatformAlertStats } from "@/lib/api";
import type { AlertStats } from "@/lib/types";
import { AlertSeverityKpiRow } from "@/components/dashboard/alert-severity-kpi-row";
import { InvestigationList } from "@/components/investigation-list";
export default function AllTenantsAlertsPage() {
  const params = useSearchParams();
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-bold">Alerts</h1>
      <PlatformAlertKpis
        filters={{
          q: params.get("q") || undefined,
          since_hours: Number(params.get("since")) || undefined,
        }}
      />
      <InvestigationList kind="alerts" tenant={null} />
    </div>
  );
}
function PlatformAlertKpis({
  filters,
}: {
  filters: { q?: string; since_hours?: number };
}) {
  const [stats, setStats] = useState<AlertStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { q, since_hours: sinceHours } = filters;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getPlatformAlertStats({ q, since_hours: sinceHours })
      .then((value) => {
        if (!cancelled) setStats(value);
      })
      .catch(() => {
        if (!cancelled) {
          setStats(null);
          setError("Failed to load alert metrics.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, sinceHours]);

  return <AlertSeverityKpiRow stats={stats} loading={loading} error={error} />;
}
