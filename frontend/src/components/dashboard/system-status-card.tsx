"use client";

import { Brain, CircleAlert, CircleCheck, Database } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { usePlatformHealth } from "@/lib/use-platform-health";
import { cn } from "@/lib/utils";

const ROWS: { key: string; label: string; icon: LucideIcon }[] = [
  { key: "mongodb", label: "Database", icon: Database },
  { key: "ollama", label: "LLM Service", icon: Brain },
];

function StatusBadge({ state }: { state: string | undefined }) {
  const online = state === "green";
  const Icon = online ? CircleCheck : CircleAlert;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2 py-1 text-[11px] font-bold",
        online ? "bg-success-container text-on-success-container" : "bg-danger-container text-on-danger-container",
      )}
    >
      <Icon className="size-3" />
      {online ? "Online" : "Offline"}
    </span>
  );
}

export function SystemStatusCard({ className }: { className?: string }) {
  const { health, loading, failed } = usePlatformHealth();

  return (
    <div className={cn("rounded-lg border bg-card px-6 py-5", className)}>
      <h2 className="text-heading font-semibold">System Status</h2>

      <div className="mt-5 space-y-4">
        {ROWS.map(({ key, label, icon: Icon }) => (
          <div key={key} className="flex items-center gap-3">
            <Icon className="size-4 shrink-0 text-primary" />
            <span className="flex-1 truncate text-sm text-foreground">
              {label}
            </span>
            {loading ? (
              <span className="h-6 w-20 animate-pulse rounded-full bg-muted" />
            ) : (
              <StatusBadge state={failed ? undefined : health?.components[key]} />
            )}
          </div>
        ))}
      </div>

      {failed && (
        <p className="mt-4 text-xs text-destructive">
          Health endpoint unreachable.
        </p>
      )}
    </div>
  );
}
