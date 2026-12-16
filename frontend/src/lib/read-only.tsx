"use client";

import { createContext, useContext, type ReactNode } from "react";

/** TENANT_VIEWER reads alerts and clusters and changes nothing. */
export function isReadOnlyRole(role: string | null | undefined): boolean {
  return role === "TENANT_VIEWER";
}

/**
 * Pages a read-only user may open. The API enforces the same boundary; this
 * only keeps the UI from showing pages whose requests would be refused.
 */
export function readOnlyMayOpen(pathname: string, tenantId: string): boolean {
  if (pathname === "/preferences" || pathname.startsWith("/onboarding"))
    return true;
  const base = `/dashboard/${tenantId}/`;
  if (!tenantId || !pathname.startsWith(base)) return false;
  const [section, next] = pathname.slice(base.length).split("/");
  if (section === "clusters") return true;
  return section === "alerts" && next !== "dead-letters";
}

const ReadOnlyContext = createContext(false);

export function ReadOnlyProvider({
  role,
  children,
}: {
  role: string | null | undefined;
  children: ReactNode;
}) {
  return (
    <ReadOnlyContext.Provider value={isReadOnlyRole(role)}>
      {children}
    </ReadOnlyContext.Provider>
  );
}

/** True when the signed-in user may only read. False outside the provider. */
export function useReadOnly(): boolean {
  return useContext(ReadOnlyContext);
}
