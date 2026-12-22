"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";

export const resourceLibraries = {
  workflow: "Workflows",
  playbook: "Playbooks",
  agent: "Agents",
  connectors: "Tools & integrations",
  modelProfiles: "Model profiles",
  pythonTools: "Python tools",
  jiraDirect: "Jira direct connections",
} as const;

export type ResourceLibraryId = keyof typeof resourceLibraries;
export type LibraryLayout = "table" | "grid";
const changeEvent = "tierx:library-layout-changed";

function subscribe(notify: () => void) {
  window.addEventListener(changeEvent, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(changeEvent, notify);
    window.removeEventListener("storage", notify);
  };
}

const defaultLayout = (): LibraryLayout => "table";

export function useLibraryLayout(library: ResourceLibraryId) {
  const { user } = useAuth();
  const key = user?.user_id
    ? `tierx:display:v1:${encodeURIComponent(user.user_id)}:${library}`
    : null;

  const read = useCallback((): LibraryLayout => {
    if (!key) return "table";
    try {
      return localStorage.getItem(key) === "grid" ? "grid" : "table";
    } catch {
      return "table";
    }
  }, [key]);

  const layout = useSyncExternalStore(subscribe, read, defaultLayout);

  function setLayout(next: LibraryLayout): boolean {
    if (!key) return false;
    try {
      if (next === "table") localStorage.removeItem(key);
      else localStorage.setItem(key, "grid");
    } catch {
      return false;
    }
    window.dispatchEvent(new Event(changeEvent));
    return true;
  }

  return [layout, setLayout] as const;
}

export function useDisplayName() {
  const { user } = useAuth();
  const key = user?.user_id
    ? "tierx:profile-name:" + encodeURIComponent(user.user_id)
    : null;
  const name = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return key ? localStorage.getItem(key) || "" : "";
      } catch {
        return "";
      }
    },
    () => "",
  );

  function saveName(value: string) {
    if (!key) return false;
    try {
      if (value.trim()) localStorage.setItem(key, value.trim());
      else localStorage.removeItem(key);
      window.dispatchEvent(new Event(changeEvent));
      return true;
    } catch {
      return false;
    }
  }
  return [name, saveName] as const;
}
