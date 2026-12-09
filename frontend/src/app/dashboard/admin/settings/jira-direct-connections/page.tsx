"use client";

import { useEffect, useState } from "react";
import { ToolNavigation } from "@/components/tool-navigation";
import { EditorBack, ResourceLibrary, TenantSelection, studioButton } from "@/components/workflow-library";
import type { JiraDirectConnection } from "@/components/workflow-node-kit";
import { useAuth } from "@/lib/auth";
import { UserRole } from "@/lib/types";
import { workflowRequest } from "@/lib/workflows";

const endpoint = "/admin/jira-direct-connections";
const empty: JiraDirectConnection = {
  code: "", name: "", cloud_id: "", project_keys: [], tenant_ids: [], enabled: true, revision: 0,
};
const input = "mt-1 w-full rounded border bg-background p-2 text-sm";

export default function JiraDirectConnections() {
  const { user } = useAuth();
  const admin = user?.role === UserRole.PLATFORM_ADMIN;
  const [items, setItems] = useState<JiraDirectConnection[]>([]);
  const [draft, setDraft] = useState<JiraDirectConnection | null>(null);
  const [projects, setProjects] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!admin) return;
    const request = new AbortController();
    workflowRequest<{ items: JiraDirectConnection[] }>(endpoint, "GET", undefined, request.signal)
      .then(({ items }) => { if (!request.signal.aborted) setItems(items); })
      .catch(() => { if (!request.signal.aborted) setProblem("Could not load connections."); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [admin]);
  function open(connection: JiraDirectConnection) {
    setDraft(connection);
    setProjects(connection.project_keys.join(", "));
    setMessage("");
    setProblem("");
    setToken("");
  }
  async function act(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setProblem("");
    try { await task(); }
    catch (error) { setProblem(error instanceof Error ? error.message : "Request failed."); }
    finally { setBusy(false); }
  }
  if (!admin) return <p>Platform administrator access required.</p>;
  if (!draft) return <ResourceLibrary library="jiraDirect" title="Jira direct connections"
    navigation={<ToolNavigation active="jira-direct" />}
    description="Use a separate Jira Cloud identity to post a comment during a workflow. Forge credentials are not used."
    createLabel="Add Jira connection" loading={loading} error={problem} onCreate={() => open(empty)}
    items={items.map((item) => ({
      id: item.code, name: item.name, description: item.project_keys.join(", "),
      metadata: `${item.tenant_ids.length} authorized tenants · v${item.revision}`,
      status: item.enabled ? "Enabled" : "Disabled", onOpen: () => open(item),
    }))} />;
  const dirty = Boolean(token || projects !== draft.project_keys.join(", ") ||
    JSON.stringify(draft) !== JSON.stringify(items.find((item) => item.code === draft.code)));
  return <section className="mx-auto max-w-3xl space-y-4 p-6">
    <ToolNavigation active="jira-direct" />
    <EditorBack label="Back to Jira direct connections" onClick={() => { setToken(""); setDraft(null); setProblem(""); }} />
    <h1 className="text-xl font-semibold">{draft.revision ? draft.name : "New Jira direct connection"}</h1>
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      void act(async () => {
        const { code, revision, ...connection } = draft;
        const saved = await workflowRequest<JiraDirectConnection>(`${endpoint}/${encodeURIComponent(code)}`, "PUT", {
          ...connection, expected_revision: revision,
          project_keys: [...new Set(projects.split(",").map((project) => project.trim().toUpperCase()).filter(Boolean))],
          ...(token ? { token } : {}),
        });
        setItems((previous) => [...previous.filter((item) => item.code !== saved.code), saved]);
        open(saved);
        setMessage("Connection saved.");
      });
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block text-sm">Connection code
          <input required className={input} disabled={!!draft.revision} value={draft.code}
            pattern="[a-z0-9][a-z0-9_-]{0,63}" onChange={(event) => setDraft({ ...draft, code: event.target.value })} />
        </label>
        <label className="block text-sm">Name
          <input required className={input} maxLength={128} value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <label className="block text-sm">Jira Cloud ID
          <input required className={input} disabled={!!draft.revision} value={draft.cloud_id}
            onChange={(event) => setDraft({ ...draft, cloud_id: event.target.value.trim().toLowerCase() })} />
        </label>
        <label className="block text-sm">Allowed project keys (comma-separated)
          <input required className={input} value={projects} onChange={(event) => setProjects(event.target.value)} />
        </label>
        <TenantSelection multiple value={draft.tenant_ids} onChange={(tenant_ids) => setDraft({ ...draft, tenant_ids })} />
        <label className="block text-sm">Scoped service-account token
          <input required={!draft.revision} className={input} type="password" autoComplete="new-password"
            placeholder={draft.revision ? "Leave empty to keep the current token" : undefined}
            value={token} onChange={(event) => setToken(event.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
          Enabled
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={studioButton} disabled={!dirty}>Save connection</button>
          <button className={studioButton} type="button" disabled={!draft.revision || !draft.enabled || dirty}
            onClick={() => void act(async () => {
              const { project_key } = await workflowRequest<{ project_key: string }>(`${endpoint}/${draft.code}/test`, "POST");
              setMessage(`Read-only permission check passed for ${project_key}. No comment was sent.`);
            })}>Test saved connection</button>
        </div>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
    {problem && <p role="alert">{problem}</p>}
  </section>;
}
