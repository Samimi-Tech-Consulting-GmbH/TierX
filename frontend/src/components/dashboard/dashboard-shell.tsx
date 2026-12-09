"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import { PlatformHealthProvider } from "@/lib/use-platform-health";
import { LatestReleaseProvider } from "@/lib/use-latest-release";
import { SelectedTenantProvider } from "@/lib/selected-tenant";

import { DashboardHeader } from "./dashboard-header";
import { Sidebar } from "../sidebar";
import { EditorChromeProvider } from "./editor-chrome";

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const pathname = usePathname();
  const studioRoute = [
    "/dashboard/admin/workflows",
    "/dashboard/admin/playbooks",
    "/dashboard/admin/agents",
  ].includes(pathname);

  useEffect(() => setNavOpen(false), [pathname]);

  return (
    <PlatformHealthProvider>
      <LatestReleaseProvider>
        <SelectedTenantProvider>
          <EditorChromeProvider>
            <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
              <DashboardHeader onMenuClick={() => setNavOpen(true)} />

              <div className="flex min-h-0 flex-1">
                <Sidebar className="hidden w-60 shrink-0 border-r border-sidebar-border lg:flex" />

                <div
                  className={cn(
                    "fixed inset-0 z-50 lg:hidden",
                    !navOpen && "pointer-events-none",
                  )}
                  inert={!navOpen}
                >
                  <div
                    className={cn(
                      "absolute inset-0 bg-black/60 transition-opacity duration-300 ease-out motion-reduce:transition-none",
                      navOpen ? "opacity-100" : "opacity-0",
                    )}
                    onClick={() => setNavOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    className={cn(
                      "absolute inset-y-0 left-0 flex w-60 max-w-[85vw] flex-col bg-sidebar shadow-xl transition-transform duration-300 ease-out motion-reduce:transition-none",
                      navOpen ? "translate-x-0" : "-translate-x-full",
                    )}
                  >
                    <div className="flex justify-end p-2">
                      <button
                        type="button"
                        onClick={() => setNavOpen(false)}
                        aria-label="Close navigation"
                        className="rounded-md p-2 text-foreground hover:bg-muted"
                      >
                        <X className="size-5" />
                      </button>
                    </div>
                    <Sidebar
                      className="min-h-0 flex-1"
                      onNavigate={() => setNavOpen(false)}
                    />
                  </div>
                </div>

                <main className="min-w-0 flex-1 overflow-y-auto">
                  <div
                    className={
                      studioRoute
                        ? "h-full min-h-0"
                        : "mx-auto w-full max-w-[1640px] px-4 py-6 md:px-6 lg:p-10"
                    }
                  >
                    {children}
                  </div>
                </main>
              </div>
            </div>
          </EditorChromeProvider>
        </SelectedTenantProvider>
      </LatestReleaseProvider>
    </PlatformHealthProvider>
  );
}
