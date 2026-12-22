"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronUp,
  Info,
  type LucideIcon,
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
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { ProductLinks } from "../product-links";
import { ReleaseStatus } from "../release-status";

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

const heading =
  "px-2 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground";

export interface AccountSection {
  title: string;
  items: { href: string; label: string; icon: LucideIcon }[];
}

export function AccountMenu({
  sections,
  onNavigate,
}: {
  sections: AccountSection[];
  onNavigate?: () => void;
}) {
  const { user, logout } = useAuth();
  const [name] = useDisplayName();
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState(false);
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
  const version =
    process.env.NEXT_PUBLIC_TIERX_RELEASE_VERSION ??
    process.env.NEXT_PUBLIC_APP_RELEASE_VERSION ??
    "development";
  const sha =
    process.env.NEXT_PUBLIC_TIERX_RELEASE_SHA ??
    process.env.NEXT_PUBLIC_APP_RELEASE_SHA ??
    "development";
  const dev = version === "development" &&
    process.env.NEXT_PUBLIC_TIERX_BUILD_DESCRIPTION?.match(/^v?(\d+\.\d+\.\d+)-(\d+)-g[\da-f]+$/i);
  const buildLabel = dev
    ? `v${dev[1]} · Dev +${dev[2]}`
    : version === "development"
      ? sha === "development"
        ? "development"
        : `Dev · ${sha.slice(0, 7)}`
      : `v${version.replace(/^v/, "")}`;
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

  const release = (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <span className="font-medium" title={sha}>
        TierX {buildLabel}
      </span>
      {version !== "development" && <ReleaseStatus installed={version} />}
    </div>
  );
  return (
    <>
      <div inert={open} className="px-2 text-muted-foreground">{release}</div>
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
            <span className="block truncate text-sm font-semibold">
              {label}
            </span>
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
          <div className="absolute bottom-full left-0 z-40 mb-1 max-h-[calc(100dvh-8rem)] w-[min(16.25rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-xl border bg-card p-1.5 shadow-lg">
            <div className="sticky top-0 z-10 border-b bg-card px-2 py-2">
              {release}
              <p className="mt-1 break-all text-xs text-muted-foreground">{user.email}</p>
            </div>
            <h3 className={heading}>Account</h3>
            <Link
              className={row}
              href="/preferences#profile"
              onClick={navigate}
            >
              <UserRound size={16} />
              My profile
            </Link>
            {!readOnly && (
              <Link className={row} href="/account/security" onClick={navigate}>
                <ShieldCheck size={16} />
                Security &amp; MFA
              </Link>
            )}
            <div className="flex items-center justify-between gap-1 pr-1">
              <Link
                className="rounded-md py-2 pl-2 pr-1 text-sm hover:bg-muted"
                href="/preferences#color-theme-heading"
                onClick={navigate}
              >
                Appearance
              </Link>
              <ThemeControl compact />
            </div>
            {sections.map(({ title, items }) => (
              <section key={title} aria-label={title} className="mt-1 border-t">
                <h3 className={heading}>{title}</h3>
                {items.map(({ href, label, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className={row}
                    onClick={navigate}
                  >
                    <Icon size={16} />
                    {label}
                  </Link>
                ))}
              </section>
            ))}
            <div className="mt-1 border-t pt-1">
              <button
                type="button"
                className={row}
                aria-haspopup="dialog"
                onClick={() => {
                  setOpen(false);
                  setAbout(true);
                }}
              >
                <Info size={16} />
                About TierX
              </button>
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
        <Dialog open={about} onOpenChange={setAbout}>
          <DialogContent finalFocus={trigger}>
            <DialogTitle>About TierX</DialogTitle>
            <ProductLinks version={version} sha={sha} />
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
