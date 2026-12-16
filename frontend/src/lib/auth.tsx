"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import { STORAGE_KEYS, hasSeenOnboarding } from "./storage";
import { ReadOnlyProvider, isReadOnlyRole } from "./read-only";

export interface AuthUser {
  mfa_enabled?: boolean;
  user_id: string;
  email: string;
  role: string;
  tenant_id: string | null;
  is_active: boolean;
}

export type Challenge = { challenge: string; step: "mfa" | "replace" };

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  login: (
    email: string,
    password: string,
    remember?: boolean,
  ) => Promise<AuthUser | Challenge>;
  verify: (
    challenge: string,
    code: string,
    remember: boolean,
  ) => Promise<AuthUser | Challenge>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

/** Default landing route after login / auth redirects. */
export function getHomeRoute(
  user: Pick<AuthUser, "role" | "tenant_id">,
): string {
  if (user.role === "PLATFORM_ADMIN") return "/dashboard/admin";
  if (user.tenant_id)
    return isReadOnlyRole(user.role)
      ? `/dashboard/${user.tenant_id}/alerts`
      : `/dashboard/${user.tenant_id}`;
  return "/login";
}

export function getPostLoginRoute(
  user: Pick<AuthUser, "role" | "tenant_id">,
): string {
  return hasSeenOnboarding() ? getHomeRoute(user) : "/onboarding";
}

const TOKEN_KEY = STORAGE_KEYS.TOKEN;
const API_BASE =
  process.env.NEXT_PUBLIC_TIERX_API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "";

/**
 * "Remember me" picks the storage: localStorage survives a browser restart,
 * sessionStorage dies with the tab. Readers must check both.
 */
export function readToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
}

export function clearToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

function writeToken(accessToken: string, remember: boolean): void {
  clearToken();
  (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, accessToken);
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

async function fetchMe(accessToken: string): Promise<AuthUser> {
  const res = await fetch(`${API_BASE}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error("Session expired");
  return res.json();
}

export async function authPost(
  path: string,
  data: object,
  token?: string | null,
) {
  const res = await fetch(`${API_BASE}/api/v1/auth/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(data),
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || "Request failed");
  return body;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const stored = readToken();
    if (!stored) {
      setIsLoading(false);
      return;
    }
    setToken(stored);
    fetchMe(stored)
      .then((u) => setUser(u))
      .catch(() => clearToken())
      .finally(() => setIsLoading(false));
  }, []);

  const authenticate = useCallback(
    async (
      path: string,
      data: object,
      remember: boolean,
    ): Promise<AuthUser | Challenge> => {
      const body = await authPost(path, data);
      if (body.challenge) return body;
      const { access_token } = body;
      const me = await fetchMe(access_token);
      writeToken(access_token, remember);
      setToken(access_token);
      setUser(me);
      return me;
    },
    [],
  );

  const login = (email: string, password: string, remember = true) =>
    authenticate("login", { email, password }, remember);
  const verify = (challenge: string, code: string, remember: boolean) =>
    authenticate("verify", { challenge, code }, remember);

  const logout = useCallback(() => {
    clearToken();
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, token, isLoading, login, verify, logout }}
    >
      <ReadOnlyProvider role={user?.role}>{children}</ReadOnlyProvider>
    </AuthContext.Provider>
  );
}
