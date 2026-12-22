"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronUp,
  LogOut,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useDisplayName } from "@/lib/display-preferences";
import { isReadOnlyRole } from "@/lib/read-only";
import { HealthPopover } from "./system-status-card";
import { TierXLogo } from "../tierx-logo";
import { ThemeControl } from "./theme-control";

export function SidebarBrand() {
  return (
    <div className="mb-5 flex items-center justify-between gap-2">
      <TierXLogo className="h-7 w-auto" />
      <HealthPopover />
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
          <div className="flex items-center justify-between gap-1 border-b pb-1 pr-1">
            <Link
              className="rounded-md py-2 pl-2 pr-1 text-sm hover:bg-muted"
              href="/preferences#color-theme-heading"
              onClick={navigate}
            >
              Appearance
            </Link>
            <ThemeControl compact />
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
