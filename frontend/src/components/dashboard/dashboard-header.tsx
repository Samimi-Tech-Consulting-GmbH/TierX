"use client";

import { CircleAlert, CircleCheck, Menu } from "lucide-react";
import Link from "next/link";

import { useAuth } from "@/lib/auth";
import { isReadOnlyRole } from "@/lib/read-only";
import { usePlatformHealth } from "@/lib/use-platform-health";
import { cn } from "@/lib/utils";
import { ThemeControl } from "./theme-control";
import { TierXLogo } from "@/components/tierx-logo";
import { useEditorChromeContent } from "./editor-chrome";

function HealthBadge() {
  const { health, loading, failed } = usePlatformHealth();

  if (loading) {
    return <span className="h-7 w-24 animate-pulse rounded-full bg-muted" />;
  }

  const healthy = !failed && health?.status === "HEALTHY";
  const label = failed ? "UNKNOWN" : (health?.status ?? "UNKNOWN");
  const Icon = healthy ? CircleCheck : CircleAlert;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[11px] font-bold tracking-wide",
        healthy
          ? "bg-success-container text-on-success-container"
          : label === "UNKNOWN"
            ? "bg-muted text-muted-foreground"
            : "bg-warning-container text-on-warning-container",
      )}
    >
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

export function DashboardHeader({ onMenuClick }: { onMenuClick: () => void }) {
  const { user } = useAuth();
  const editor = useEditorChromeContent();

  return (
    <header
      className={`flex shrink-0 items-center gap-3 border-b border-border bg-surface px-4 lg:px-6 ${editor ? "min-h-[64px] py-2" : "h-16"}`}
    >
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="rounded-md p-2 text-foreground hover:bg-muted lg:hidden"
      >
        <Menu className="size-5" />
      </button>

      {editor ? (
        <div className="min-w-0 flex-1">{editor}</div>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-2">
            <TierXLogo className="h-7 w-auto" />
          </div>

          <div className="ml-auto flex items-center gap-3 sm:gap-4">
            <HealthBadge />

            <ThemeControl />

            {isReadOnlyRole(user?.role) ? (
              <div className="min-w-0 max-w-64 rounded-md bg-muted px-3 py-1.5">
                <p className="hidden truncate text-sm text-foreground sm:block">{user?.email}</p>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <span className="hidden sm:inline">{user?.role?.replace(/_/g, " ")} · </span>Read only
                </p>
              </div>
            ) : (
              <Link href="/account/security" className="min-w-0 max-w-64 rounded-md bg-muted px-3 py-1.5 hover:bg-accent" title="Account settings · Security">
                <p className="hidden truncate text-sm text-foreground sm:block">{user?.email}</p>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <span className="hidden sm:inline">{user?.role?.replace(/_/g, " ")} · </span>Security
                </p>
              </Link>
            )}
          </div>
        </>
      )}
    </header>
  );
}
