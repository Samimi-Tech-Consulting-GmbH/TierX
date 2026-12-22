"use client";

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";

import { getPlatformHealth } from "./api";
import type { PlatformHealth } from "./types";

const POLL_INTERVAL_MS = 30_000;

interface PlatformHealthState {
  health: PlatformHealth | null;
  loading: boolean;
  checking: boolean;
  checkedAt: Date | null;
  failed: boolean;
  reload: () => Promise<void>;
}

const PlatformHealthContext = createContext<PlatformHealthState | null>(null);

export function PlatformHealthProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<PlatformHealth | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [checking, setChecking] = useState(false);
  const pending = useRef(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    try {
      setHealth(await getPlatformHealth());
      setFailed(false);
    } catch {
      setHealth(null);
      setFailed(true);
    } finally {
      setCheckedAt(new Date());
      setChecking(false);
      pending.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [load]);

  const value = useMemo(
    () => ({
      health,
      loading: !checkedAt,
      checking,
      checkedAt,
      failed,
      reload: load,
    }),
    [health, checking, checkedAt, failed, load],
  );

  return createElement(PlatformHealthContext.Provider, { value }, children);
}

export function usePlatformHealth() {
  const value = useContext(PlatformHealthContext);
  if (!value) {
    throw new Error(
      "usePlatformHealth must be used inside PlatformHealthProvider",
    );
  }
  return value;
}
