"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronsUpDown, Settings } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { ProductLinks } from "../product-links";
import { cn } from "@/lib/utils";

export interface SettingsMenuItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export function SettingsMenu({
  items,
  onNavigate,
}: {
  items: SettingsMenuItem[];
  onNavigate?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors",
          open
            ? "bg-brand-container text-on-brand-container"
            : "text-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Settings className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">Settings</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-full max-h-[calc(100dvh-8rem)] overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-lg">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => {
                setOpen(false);
                onNavigate?.();
              }}
              className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <item.icon className="size-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          ))}
          <details className="border-t p-2 text-sm">
            <summary className="cursor-pointer px-1 py-1">About TierX</summary>
            <ProductLinks
              version={
                process.env.NEXT_PUBLIC_TIERX_RELEASE_VERSION ??
                process.env.NEXT_PUBLIC_APP_RELEASE_VERSION ??
                "development"
              }
              sha={
                process.env.NEXT_PUBLIC_TIERX_RELEASE_SHA ??
                process.env.NEXT_PUBLIC_APP_RELEASE_SHA ??
                "development"
              }
            />
          </details>
        </div>
      )}
    </div>
  );
}
