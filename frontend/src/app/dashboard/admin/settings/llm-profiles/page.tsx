"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { UserRole } from "@/lib/types";
import { workflowRequest } from "@/lib/workflows";
import { modelProviders, providerLabel, toolModeLabel } from "@/lib/workflow-model-profiles";
import {
  ResourceLibrary,
  EditorBack,
  TenantSelection,
} from "@/components/workflow-library";

type Profile = {
  profile_code: string;
  provider: string;
  base_url: string;
  model: string;
  tenant_ids: string[];
  allow_external_data: boolean;
  enabled: boolean;
  tool_mode: string;
  temperature: number;
  max_tokens: number;
  context_tokens: number;
  timeout_seconds: number;
  revision: number;
  tested?: boolean;
  credential_configured?: boolean;
};
const initial: Profile = {
  profile_code: "local-analysis",
  provider: "ollama",
  base_url: "http://ollama:11434",
  model: "phi3:latest",
  tenant_ids: [],
  allow_external_data: false,
  enabled: true,
  tool_mode: "disabled",
  temperature: 0,
  max_tokens: 2048,
  context_tokens: 2048,
  timeout_seconds: 120,
  revision: 0,
};

function editableFields(profile: Profile) {
  return {
    ...Object.fromEntries(
      Object.keys(initial).filter((key) => key !== "revision")
        .map((key) => [key, profile[key as keyof Profile]]),
    ),
    context_tokens: profile.context_tokens ?? initial.context_tokens,
    tenant_ids: [...profile.tenant_ids].sort(),
  };
}

export default function Page() {
  const { user } = useAuth();
  const [profiles, setProfiles] = useState<Profile[]>([]),
    [profile, setProfile] = useState(initial);
  const [apiKey, setApiKey] = useState(""),
    [message, setMessage] = useState(""),
    [savedMessage, setSavedMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    if (user?.role === UserRole.PLATFORM_ADMIN)
      workflowRequest<{ items: Profile[] }>("/admin/llm-profiles")
        .then((r) => setProfiles(r.items))
        .catch((e) => setMessage(e.message))
        .finally(() => setLoading(false));
  }, [user?.role]);
  async function submit(test = false) {
    setBusy(true);
    setMessage("");
    try {
      const row = test
        ? (
            await workflowRequest<{ profile: Profile }>(
              `/admin/llm-profiles/${profile.profile_code}/test`,
              "POST",
            )
          ).profile
        : await workflowRequest<Profile>(
            `/admin/llm-profiles/${profile.profile_code}`,
            "PUT",
            {
              ...editableFields(profile),
              expected_revision: profile.revision,
              ...(apiKey ? { api_key: apiKey } : {}),
            },
          );
      setProfile(row);
      setApiKey("");
      setProfiles((previous) => previous.some((item) => item.profile_code === row.profile_code)
        ? previous.map((item) => item.profile_code === row.profile_code ? row : item)
        : [...previous, row]);
      if (test) {
        setMessage("Configured protocol and structured inference passed.");
      } else {
        setSavedMessage("Profile saved.");
        setEditing(false);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Operation failed");
    } finally {
      setBusy(false);
    }
  }
  if (user?.role !== UserRole.PLATFORM_ADMIN)
    return <p>Platform administrator access required.</p>;
  const original = profiles.find(
    (p) => p.profile_code === profile.profile_code,
  );
  const provider = modelProviders[profile.provider as keyof typeof modelProviders];
  const canRetainKey = original?.credential_configured &&
    original.provider === profile.provider &&
    original.base_url.replace(/\/$/, "") === profile.base_url.replace(/\/$/, "");
  const dirty = Boolean(
    apiKey || JSON.stringify(editableFields(profile)) !==
      JSON.stringify(editableFields(profile.revision ? original || profile : initial)),
  );
  if (!editing)
    return (
      <ResourceLibrary
        library="modelProfiles"
        title="Model profiles"
        description="Choose the local or approved external models your agents and analysis steps can use. Test each saved profile before publishing a workflow."
        createLabel="Add model profile"
        loading={loading}
        error={message}
        navigation={savedMessage && <p role="status">{savedMessage}</p>}
        onCreate={() => {
          setProfile(initial);
          setApiKey("");
          setEditing(true);
          setMessage("");
          setSavedMessage("");
        }}
        items={profiles.map((p) => ({
          id: p.profile_code,
          name: p.profile_code,
          description:
            p.model +
            " · " +
            providerLabel(p.provider) + " · " + toolModeLabel(p.tool_mode),
          metadata:
            "v" +
            p.revision +
            " · " +
            p.tenant_ids.length +
            " authorized tenants",
          status: !p.enabled ? "Disabled" : p.tested ? "Tested" : "Needs test",
          onOpen: () => {
            setProfile({ ...p, context_tokens: p.context_tokens ?? 2048 });
            setApiKey("");
            setEditing(true);
            setMessage("");
            setSavedMessage("");
          },
        }))}
      />
    );
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <EditorBack
        label="Back to model profiles"
        onClick={() => {
          if (busy) return;
          if (dirty && !confirm("Discard unsaved profile changes?")) return;
          setEditing(false);
          setApiKey("");
          setMessage("");
        }}
      />
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">
          {profile.revision ? profile.profile_code : "New model profile"}
        </h1>
        <span className="rounded-full bg-muted px-3 py-1 text-xs">
          {dirty ? "Unsaved changes" : profile.tested ? "Tested" : "Needs test"}
        </span>
      </header>
      <p className="text-sm leading-6 text-muted-foreground">
        Credentials are write-only and encrypted. External inference requires
        platform-admin approval and tenant grants. Approved external models may
        receive normalized alert fields, upstream findings, and tool evidence.
      </p>
      {message && <p role="status">{message}</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}>
      <fieldset disabled={busy} className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-5 text-lg font-semibold">
          Model connection & limits
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["profile_code", "base_url", "model"] as const).map((field) => (
            <label key={field} className="space-y-1">
              {
                {
                  profile_code: "Profile identifier",
                  base_url: "Server URL",
                  model: "Model name",
                }[field]
              }
              <input
                className="w-full rounded border bg-background p-2"
                disabled={
                  busy || (field === "profile_code" && profile.revision > 0) ||
                  (field === "base_url" && provider?.fixed)
                }
                value={profile[field]}
                onChange={(e) => {
                  if (field === "base_url") setApiKey("");
                  setProfile({ ...profile, [field]: e.target.value });
                }}
              />
            </label>
          ))}
          <label>
            Provider
            <select
              className="w-full rounded border bg-background p-2"
              value={profile.provider}
              onChange={(e) => {
                const next = e.target.value as keyof typeof modelProviders;
                setApiKey("");
                setProfile({
                  ...profile, provider: next, base_url: modelProviders[next].url,
                  model: "", allow_external_data: false,
                });
              }}
            >
              {Object.entries(modelProviders).map(([id, entry]) => (
                <option key={id} value={id}>{entry.label}</option>
              ))}
            </select>
          </label>
          <label>
            Tool protocol
            <select
              className="w-full rounded border bg-background p-2"
              value={profile.tool_mode}
              onChange={(e) =>
                setProfile({ ...profile, tool_mode: e.target.value })
              }
            >
              <option value="disabled">Analysis only</option>
              <option value="native">Native tool calling</option>
              <option value="json_emulated">JSON-emulated tool calling</option>
            </select>
          </label>
          <label>
            Provider API key {canRetainKey ? "(leave empty to retain)" : provider?.fixed ? "(required)" : "(optional)"}
            <input
              type="password"
              autoComplete="off"
              className="w-full rounded border bg-background p-2"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </label>
          {(
            [
              "temperature",
              "max_tokens",
              "context_tokens",
              "timeout_seconds",
            ] as const
          ).filter((field) =>
            (field !== "temperature" || !provider?.fixed) &&
            (field !== "context_tokens" || profile.provider === "ollama"),
          ).map((field) => (
            <label key={field}>
              {
                {
                  temperature: "Temperature",
                  max_tokens: "Output token limit",
                  context_tokens: "Context window (tokens)",
                  timeout_seconds: "Timeout (seconds)",
                }[field]
              }
              <input
                type="number"
                className="w-full rounded border bg-background p-2"
                value={profile[field]}
                onChange={(e) =>
                  setProfile({ ...profile, [field]: Number(e.target.value) })
                }
              />
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              checked={profile.allow_external_data}
              onChange={(e) =>
                setProfile({
                  ...profile,
                  allow_external_data: e.target.checked,
                })
              }
            />{" "}
            Permit external inference for the listed tenants
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.enabled}
              onChange={(e) =>
                setProfile({ ...profile, enabled: e.target.checked })
              }
            />{" "}
            Enabled
          </label>
        </div>
      </section>
      <TenantSelection
        multiple
        value={profile.tenant_ids}
        onChange={(tenant_ids) => setProfile({ ...profile, tenant_ids })}
        disabled={busy}
      />
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-primary px-4 py-2 text-primary-foreground"
        >
          Save profile
        </button>
        <button
          type="button"
          disabled={busy || !profile.revision || dirty || !profile.enabled}
          className="rounded border p-2"
          onClick={() => void submit(true)}
        >
          Test saved profile
        </button>
      </div>
      </fieldset>
      </form>
    </main>
  );
}
