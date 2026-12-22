"use client";

import { Popover } from "@base-ui/react/popover";
import { RefreshCw, X } from "lucide-react";
import { usePlatformHealth } from "@/lib/use-platform-health";
import { cn } from "@/lib/utils";

const states = {
  green: ["Healthy", "bg-emerald-500"],
  amber: ["Degraded", "bg-amber-500"],
  red: ["Unhealthy", "bg-destructive"],
  optional: ["Optional", "bg-muted-foreground"],
  disabled: ["Disabled", "bg-muted-foreground"],
  unknown: ["Unknown", "bg-muted-foreground"],
};

function HealthDetails() {
  const { health, loading, checking, checkedAt, failed, reload } =
    usePlatformHealth();
  const c = health?.components;
  const rows = [
    ["Backend API", failed ? "red" : health ? "green" : undefined],
    ["MongoDB", c?.mongodb],
    ["Workflow engine", c?.workflow_engine],
    ["Ollama", c?.ollama],
    [
      "Knowledge base processor",
      health?.knowledge_base_processing_enabled === false
        ? "disabled"
        : c?.knowledge_base_processor,
    ],
  ] as const;
  return (
    <>
      <dl className="my-3 divide-y">
        {rows.map(([label, code]) => {
          const [text, dot] =
            code && Object.hasOwn(states, code)
              ? states[code as keyof typeof states]
              : states.unknown;
          return (
            <div
              key={label}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <dt>{label}</dt>
              <dd className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
                <span className={cn("size-2 rounded-full", dot)} />
                {loading
                  ? "Checking"
                  : failed && label === "Backend API"
                    ? "Unavailable"
                    : text}
              </dd>
            </div>
          );
        })}
      </dl>
      {failed && (
        <p role="alert" className="mb-3 text-xs text-destructive">
          Health check failed. Component statuses are unavailable.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="text-xs text-muted-foreground" role="status">
          Last check:{" "}
          {checkedAt ? (
            <time
              dateTime={checkedAt.toISOString()}
              title={checkedAt.toLocaleString()}
            >
              {checkedAt.toLocaleTimeString()}
            </time>
          ) : (
            "Pending"
          )}
          <p>Auto-refresh every 30s</p>
        </div>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium hover:bg-muted disabled:opacity-60"
          disabled={checking || loading}
          onClick={() => void reload()}
        >
          <RefreshCw
            className={cn("size-3.5", checking && "motion-safe:animate-spin")}
          />
          {checking ? "Checking…" : "Refresh"}
        </button>
      </div>
    </>
  );
}

export function HealthPopover() {
  const { health, loading, failed } = usePlatformHealth();
  const status = loading
    ? "Checking"
    : failed || !health
      ? "Unknown"
      : health.status === "UNHEALTHY"
        ? "Unhealthy"
        : health.components?.workflow_engine === "amber"
          ? "Degraded"
          : health.status === "HEALTHY"
            ? "Healthy"
            : "Unknown";
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={"Platform health: " + status}
        className="flex items-center gap-1.5 rounded-full px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted"
      >
        <span
          className={cn(
            "size-2 rounded-full",
            status === "Healthy"
              ? "bg-emerald-500"
              : status === "Unhealthy"
                ? "bg-destructive"
                : loading
                  ? "bg-muted-foreground"
                  : "bg-amber-500",
          )}
        />
        {status}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[70]"
        >
          <Popover.Popup className="max-h-[var(--available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-xl border bg-card p-4 text-foreground shadow-xl">
            <div className="flex items-center justify-between">
              <Popover.Title className="font-semibold">
                Platform health
              </Popover.Title>
              <Popover.Close
                aria-label="Close health details"
                className="rounded-md p-1.5 hover:bg-muted"
              >
                <X size={16} />
              </Popover.Close>
            </div>
            <HealthDetails />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function SystemStatusCard({ className }: { className?: string }) {
  return (
    <div className={cn("rounded-lg border bg-card px-5 py-4", className)}>
      <h2 className="text-heading font-semibold">System Status</h2>
      <HealthDetails />
    </div>
  );
}
