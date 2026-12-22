"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { workflowRequest } from "@/lib/workflows";
import { useReadOnly } from "@/lib/read-only";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { TenantSelection } from "@/components/workflow-library";

type Manual = {
  code: string;
  name: string;
  revision: number;
  create_alert: boolean;
};
type Draft = {
  code: string;
  configuration: unknown;
  draft_version: number;
  tenant_ids: string[];
};
const field = "w-full rounded-md border bg-background p-2 text-sm";
export function Launch({
  disabled = false,
  describeError,
  draft,
  tenant,
  clusters = [],
}: {
  disabled?: boolean;
  describeError?: (error: string) => string;
  draft?: Draft;
  tenant?: string;
  clusters?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(tenant || draft?.tenant_ids[0] || "");
  const [choices, setChoices] = useState<Manual[]>([]);
  const [code, setCode] = useState("");
  const [submission, setSubmission] = useState("");
  const [targets, setTargets] = useState("");
  const isManual = (
    draft?.configuration as {
      nodes?: { type: string; config: { trigger?: string } }[];
    }
  )?.nodes?.some((n) => n.type === "entry" && n.config.trigger === "manual");
  const jira = (
    draft?.configuration as {
      nodes?: { type: string; config: { trigger?: string } }[];
    }
  )?.nodes?.some((n) => n.type === "entry" && n.config.trigger === "jira");
  const [raw, setRaw] = useState("{}");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const [trace, setTrace] = useState("");
  const selection = clusters;
  const manual = choices.find((c) => c.code === code);
  const readOnly = useReadOnly();
  async function show() {
    setOpen(true);
    setTrace("");
    setError("");
    if (!tenant || draft) return;
    setBusy(true);
    setChoices([]);
    setCode("");
    try {
      const { items } = await workflowRequest<{ items: Manual[] }>(
        "/workflows/manual/tenants/" +
          encodeURIComponent(tenant) +
          "/available",
      );
      setChoices(items);
      setCode(items[0]?.code || "");
      if (!items.length)
        setError("No published manual workflows for this tenant.");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setError("");
    try {
      const payload = JSON.parse(raw);
      if (!payload || Array.isArray(payload) || typeof payload !== "object")
        throw Error("Enter a JSON object.");
      setRaw(JSON.stringify(payload, null, 2));
      if (
        !window.confirm(
          "Run live? This may create alerts, save cluster analyses, call models or external tools, and post Jira comments.",
        )
      )
        return;
      setBusy(true);
      const endpoint =
        "/workflows/" +
        encodeURIComponent(draft?.code || code) +
        "/tenants/" +
        encodeURIComponent(tenant || id) +
        (draft ? "/test" : "/manual?revision=" + manual?.revision);
      const key = JSON.stringify([
        endpoint,
        payload,
        draft,
        clusters,
        submission,
        targets,
      ]);
      if (attempt.current?.key !== key)
        attempt.current = { key, id: crypto.randomUUID() };
      const result = await workflowRequest<{ trace_url: string }>(
        endpoint,
        "POST",
        {
          payload,
          confirmed: true,
          request_id: attempt.current.id,
          cluster_ids: draft
            ? targets
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean)
            : clusters,
          ...(draft
            ? {
                configuration: draft.configuration,
                draft_version: draft.draft_version,
                jira_submission_id: jira && submission ? submission : undefined,
              }
            : {}),
        },
      );
      attempt.current = null;
      setTrace(result.trace_url);
      if (draft) window.open(result.trace_url, "_blank", "noopener,noreferrer");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Run failed";
      setError(describeError ? describeError(message) : message);
    } finally {
      setBusy(false);
    }
  }
  if (readOnly) return null;
  return (
    <>
      <Button variant="outline" type="button" disabled={disabled} onClick={show}>
        <Play size={14} />
        {draft
          ? "Test run"
          : selection.length
            ? "Send to workflow (" + selection.length + ")"
            : "Run workflow"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>
            {draft ? "Test current draft" : "Run manual workflow"}
          </DialogTitle>
          <DialogDescription>
            Live execution · Can write records, invoke models, call external
            tools and post Jira comments.
          </DialogDescription>
          {draft ? (
            <>
              <TenantSelection
                label="Test tenant"
                value={id ? [id] : []}
                onChange={(v) => setId(v[0] || "")}
              />
              {!draft.draft_version || !draft.tenant_ids.includes(id) ? (
                <p>Save your tenant grants before testing.</p>
              ) : null}
            </>
          ) : (
            <label>
              Workflow
              <select
                className={field}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              >
                {choices.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} · v{c.revision} ·{" "}
                    {c.create_alert ? "Creates alert" : "Context only"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selection.length > 0 && (
            <details>
              <summary>{clusters.length} clusters in one run</summary>
              <p className="break-all text-xs">{selection.join(", ")}</p>
            </details>
          )}
          {draft && isManual && (
            <label>
              Selected cluster IDs (optional, comma separated)
              <input
                className={field}
                value={targets}
                onChange={(e) => setTargets(e.target.value)}
              />
            </label>
          )}
          {jira && (
            <label>
              Existing Jira submission ID for live delivery
              <input
                className={field}
                value={submission}
                onChange={(e) => setSubmission(e.target.value)}
              />
            </label>
          )}
          <label>
            JSON input
            <textarea
              rows={8}
              spellCheck={false}
              className={field + " font-mono"}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
            />
          </label>
          <button
            className="text-left text-sm text-primary"
            onClick={() => {
              try {
                setRaw(JSON.stringify(JSON.parse(raw), null, 2));
                setError("");
              } catch {
                setError("Invalid JSON");
              }
            }}
          >
            Format JSON
          </button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {trace && (
            <Link
              className="text-primary underline"
              href={trace}
              target="_blank"
            >
              Run accepted · Open Debug
            </Link>
          )}
          <Button
            disabled={
              busy ||
              (draft
                ? !draft.draft_version || !draft.tenant_ids.includes(id)
                : !manual)
            }
            onClick={start}
          >
            {busy ? "Working…" : trace ? "Run again" : "Run live"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function useSelection(
  kind: "alerts" | "clusters",
  tenant?: string | null,
  onChange?: () => void,
) {
  const [selected, setSelected] = useState<{ tenant: string; ids: string[] }>({
    tenant: "",
    ids: [],
  });
  const ids = tenant && selected.tenant !== tenant ? [] : selected.ids;
  const owner = tenant || selected.tenant;
  const readOnly = useReadOnly();
  function checkbox(id: string, tid?: string | null) {
    if (!tid || readOnly) return null;
    const checked = owner === tid && ids.includes(id);
    return (
      <input
        type="checkbox"
        className="m-2 accent-primary"
        aria-label={"Select " + id}
        checked={checked}
        disabled={
          (!!ids.length && owner !== tid) || (ids.length >= 200 && !checked)
        }
        onClick={(e) => e.stopPropagation()}
        onChange={() =>
          setSelected({
            tenant: tid,
            ids: checked ? ids.filter((x) => x !== id) : [...ids, id],
          })
        }
      />
    );
  }
  return {
    checkbox,
    button:
      !readOnly &&
      owner &&
      (ids.length > 0 || (kind === "clusters" && tenant)) ? (
        <div className="flex items-center gap-2">
          {kind === "alerts" ? (
            <GroupAlerts
              key={owner + ids.join(":")}
              tenant={owner}
              ids={ids}
              done={() => {
                setSelected({ tenant: "", ids: [] });
                onChange?.();
              }}
            />
          ) : (
            <Launch key={owner + ids.join(":")} tenant={owner} clusters={ids} />
          )}
          {ids.length > 0 && (
            <button
              className="text-xs underline"
              onClick={() => setSelected({ tenant: "", ids: [] })}
            >
              Clear selection
            </button>
          )}
        </div>
      ) : null,
  };
}

function GroupAlerts({
  tenant,
  ids,
  done,
}: {
  tenant: string;
  ids: string[];
  done: () => void;
}) {
  const [mode, setMode] = useState(""),
    [name, setName] = useState(""),
    [target, setTarget] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [groups, setGroups] = useState<{ cluster_id: string; name: string }[]>(
    [],
  );
  const base = "/tenants/" + encodeURIComponent(tenant);
  async function show() {
    setMode("existing");
    setError("");
    setTarget("");
    setGroups([]);
    try {
      const rows = [];
      for (let skip = 0; ; skip += 100) {
        const page = await workflowRequest<{
          items: typeof groups;
          total: number;
        }>(
          base +
            "/investigation-list/clusters?manual=true&limit=100&skip=" +
            skip,
          "GET",
        );
        rows.push(...page.items);
        if (rows.length >= page.total || !page.items.length) break;
      }
      setGroups(rows);
    } catch {
      setError("Could not load manual clusters.");
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await workflowRequest(
        base +
          "/manual-clusters" +
          (mode === "existing"
            ? "/" + encodeURIComponent(target) + "/members"
            : ""),
        "POST",
        { alert_ids: ids, ...(mode === "new" ? { name: name.trim() } : {}) },
      );
      done();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update membership.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        onClick={() => {
          setMode("new");
          setError("");
        }}
      >
        Create cluster ({ids.length})
      </Button>
      <Button variant="outline" onClick={show}>
        Add to cluster
      </Button>
      <Dialog
        open={!!mode}
        onOpenChange={(v) => {
          if (!v && !busy) setMode("");
        }}
      >
        <DialogContent>
          <DialogTitle>
            {mode === "new" ? "Create cluster" : "Add to cluster"}
          </DialogTitle>
          <DialogDescription>
            {ids.length} selected · Existing memberships stay unchanged.
          </DialogDescription>
          {mode === "new" ? (
            <input
              className={field}
              aria-label="Cluster name"
              placeholder="Cluster name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          ) : (
            <select
              aria-label="Manual cluster"
              className={field}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Choose a manual cluster</option>
              {groups.map((g) => (
                <option key={g.cluster_id} value={g.cluster_id}>
                  {g.name} · {g.cluster_id.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={busy || !(mode === "new" ? name.trim() : target)}
            onClick={save}
          >
            {busy ? "Saving…" : "Save membership"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
