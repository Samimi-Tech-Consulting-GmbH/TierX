"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronUp,
  LogOut,
  ShieldCheck,
  UserRound,
  Palette,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useDisplayName } from "@/lib/display-preferences";
import { isReadOnlyRole } from "@/lib/read-only";
import { usePlatformHealth } from "@/lib/use-platform-health";
import { TierXLogo } from "../tierx-logo";
import { ThemeControl } from "./theme-control";

export function SidebarBrand() {
  const { health, loading, failed } = usePlatformHealth();
  const status = loading
    ? "Checking"
    : failed
      ? "Unknown"
      : (health?.status ?? "Unknown");
  return (
    <div className="mb-5 flex items-center justify-between gap-2">
      <TierXLogo className="h-7 w-auto" />
      <span
        role="status"
        title="Platform health"
        className={
          "flex items-center gap-1.5 rounded-full px-2 py-1 text-xs " +
          (status === "HEALTHY" || loading
            ? "text-muted-foreground"
            : "bg-warning-container text-on-warning-container")
        }
      >
        <span className="sr-only">Platform health: </span>
        <span
          className={
            "size-2 rounded-full " +
            (status === "HEALTHY" ? "bg-emerald-500" : "bg-current")
          }
        />
        <span className="capitalize">{status.toLowerCase()}</span>
      </span>
    </div>
  );
}

const row =
  "flex w-full items-center gap-2 rounded-md p-2 text-sm hover:bg-muted";

export function AccountMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth();
  const [name] = useDisplayName();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  if (!user) return null;
  const readOnly = isReadOnlyRole(user.role);
  const label = name || user.email?.split("@")[0] || "Account";
  const parts = label.split(/\s+/);
  const initials = (parts.length > 1 ? [parts[0], parts.at(-1)!] : parts)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  const role =
    user.role === "PLATFORM_ADMIN"
      ? "Platform administrator"
      : user.role === "TENANT_ADMIN"
        ? "Tenant administrator"
        : readOnly
          ? "Viewer · Read only"
          : "Tenant operator";
  function navigate() {
    setOpen(false);
    onNavigate?.();
  }

  return (
    <div
      ref={root}
      className="relative mt-2 border-t pt-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={"Account: " + label + ", " + role}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-xl p-2 text-left hover:bg-muted aria-expanded:bg-muted"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-container text-sm font-semibold text-on-brand-container">
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{label}</span>
          <span className="block text-xs text-muted-foreground">{role}</span>
        </span>
        <ChevronUp
          className={
            "size-4 shrink-0 text-muted-foreground " +
            (open ? "rotate-180" : "")
          }
        />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-40 mb-1 max-h-[calc(100dvh-6rem)] w-full overflow-y-auto rounded-xl border bg-card p-1.5 shadow-lg">
          <p className="break-all border-b px-2 py-2 text-xs text-muted-foreground">
            {user.email}
          </p>
          <Link className={row} href="/preferences#profile" onClick={navigate}>
            <UserRound size={16} />
            My profile
          </Link>
          {!readOnly && (
            <Link className={row} href="/account/security" onClick={navigate}>
              <ShieldCheck size={16} />
              Security &amp; MFA
            </Link>
          )}
          <Link
            className={row}
            href="/preferences#color-theme-heading"
            onClick={navigate}
          >
            <Palette size={16} />
            Appearance
          </Link>
          <div className="flex justify-center border-b pb-2">
            <ThemeControl />
          </div>
          <button
            type="button"
            className={row + " mt-1 text-destructive"}
            onClick={() => {
              setOpen(false);
              logout();
            }}
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
