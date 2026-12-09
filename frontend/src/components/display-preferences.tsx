"use client";

import { LibraryLayoutControl } from "@/components/library-layout-control";
import { resourceLibraries, type ResourceLibraryId } from "@/lib/display-preferences";
import { useAuth } from "@/lib/auth";
import { ThemeControl } from "@/components/dashboard/theme-control";

export function DisplayPreferences() {
  const { user } = useAuth();
  const canAccessLibraries = user?.role === "PLATFORM_ADMIN";
  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Display preferences</h1>
        <p className="text-muted-foreground">These settings apply in this browser. Library layouts are saved separately for each account.</p>
      </header>
      <section aria-labelledby="color-theme-heading" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-5">
        <div>
          <h2 id="color-theme-heading" className="text-heading font-semibold">Color theme</h2>
          <p className="mt-1 text-sm text-muted-foreground">Use Light, Dark, or follow your system.</p>
        </div>
        <ThemeControl />
      </section>
      {canAccessLibraries && (
        <section aria-labelledby="library-layouts-heading" className="rounded-lg border bg-card p-5">
          <h2 id="library-layouts-heading" className="text-heading font-semibold">Library layouts</h2>
          <p className="mt-1 text-sm text-muted-foreground">Table is the default. Choose Grid wherever you prefer cards.</p>
          <ul className="mt-4 divide-y">
            {(Object.entries(resourceLibraries) as [ResourceLibraryId, string][]).map(([id, title]) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm font-medium">{title}</span>
                <LibraryLayoutControl library={id} label={`${title} layout`} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
