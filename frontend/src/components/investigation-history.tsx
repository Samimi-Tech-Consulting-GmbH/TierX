"use client";
import { useEffect, useState } from "react";
import { ChevronDown, Code2, GitBranch, RefreshCw } from "lucide-react";
import { workflowRequest } from "@/lib/workflows";
import { useReadOnly } from "@/lib/read-only";
import { formatLocaleDateTime } from "@/lib/datetime";
import { WorkflowRunView } from "./workflow-run-view";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type Analysis = {
  result: unknown;
  verdict?: string;
  analysis_id?: string;
  model?: string;
  alert_id?: string;
};
type Run = {
  run_id: string;
  state: string;
  definition_ref: string;
  created_at: string;
  trigger_type?: string;
  test_run?: boolean;
  direct: boolean;
  member_ids: string[];
  analyses: Analysis[];
  error?: { type?: string };
};
type Page = { items: Run[]; total: number };

const PAGE_SIZE = 10;
const inProgress = (state: string) =>
  ["PENDING", "RUNNING", "WAITING"].includes(state);
const human = (s: string) =>
  s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && v != null && typeof v === "object" && !Array.isArray(v);

export function ResultFields({
  value,
  depth = 0,
}: {
  value: unknown;
  depth?: number;
}) {
  if (depth > 12)
    return <span>Further nesting available in the raw result.</span>;
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ul className="ml-4 list-disc space-y-2">
        {value.map((item, i) => (
          <li key={i}>
            <ResultFields value={item} depth={depth + 1} />
          </li>
        ))}
      </ul>
    ) : (
      <span>None</span>
    );
  if (record(value)) {
    const fields = Object.entries(value);
    return fields.length ? (
      <dl
        className={
          depth ? "space-y-2 border-l pl-3" : "grid gap-4 sm:grid-cols-2"
        }
      >
        {fields.map(([name, v]) => (
          <div
            key={name}
            className={
              (typeof v === "string" && v.length > 100) || typeof v === "object"
                ? "col-span-full min-w-0"
                : "min-w-0"
            }
          >
            <dt className="mb-1 break-words text-xs font-medium text-muted-foreground">
              {human(name)}
            </dt>
            <dd className="break-words text-sm">
              <ResultFields value={v} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    ) : (
      <span>No fields</span>
    );
  }
  return (
    <span className="whitespace-pre-wrap break-words">
      {typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}
    </span>
  );
}

function Result({ analysis }: { analysis: Analysis }) {
  const [raw, setRaw] = useState(false);
  const fields = record(analysis.result) ? { ...analysis.result } : null;
  const headline = fields?.headline;
  if (fields && typeof headline === "string") delete fields.headline;
  return (
    <section className="space-y-4 rounded-lg border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">
            {typeof headline === "string" ? headline : "Analysis result"}
          </h4>
          <div className="break-all text-xs text-muted-foreground">
            {[analysis.model, analysis.alert_id].filter(Boolean).join(" · ")}
          </div>
        </div>
        <button
          className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs hover:bg-muted"
          onClick={() => setRaw(true)}
        >
          <Code2 size={15} />
          Show raw result
        </button>
      </div>
      {(!fields || Object.keys(fields).length > 0) && (
        <ResultFields value={fields ?? analysis.result} />
      )}
      <Dialog open={raw} onOpenChange={setRaw}>
        <DialogContent className="sm:max-w-3xl">
          <DialogTitle>Raw result</DialogTitle>
          <pre className="max-h-[70dvh] overflow-auto rounded-lg bg-muted p-4 text-xs">
            {JSON.stringify(analysis.result, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RunRow({
  run,
  tenantId,
  cluster,
}: {
  run: Run;
  tenantId: string;
  cluster: boolean;
}) {
  const [open, setOpen] = useState(false);
  const readOnly = useReadOnly();
  const first = run.analyses[0];
  const fields = record(first?.result) ? first.result : {};
  const verdict = [
    ...new Set(
      run.analyses
        .map((a) => {
          const data = record(a.result) ? a.result : {};
          const v = a.verdict || data.verdict || data.final_verdict;
          return typeof v === "string" ? human(v) : "";
        })
        .filter(Boolean),
    ),
  ].join(" · ");
  const title =
    fields.headline ||
    fields.summary ||
    fields.narrative ||
    fields.assessment ||
    first?.result;
  const pending = inProgress(run.state);
  const status =
    run.state === "SUCCEEDED"
      ? "Completed"
      : pending
        ? "In progress"
        : run.state === "SUCCEEDED_WITH_WARNINGS"
          ? "Completed with warnings"
          : human(run.state.toLowerCase());
  const color =
    pending || run.state === "SUCCEEDED_WITH_WARNINGS"
      ? "bg-warning-container text-on-warning-container"
      : run.state === "SUCCEEDED"
        ? "bg-success-container text-on-success-container"
        : "bg-danger-container text-on-danger-container";
  return (
    <article className="min-w-0 border-t">
      <button
        type="button"
        className="flex w-full items-center gap-3 p-4 text-left hover:bg-muted/50 sm:px-5"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <p className="break-all text-xs text-muted-foreground">
            {formatLocaleDateTime(run.created_at)} ·{" "}
            {run.test_run ? "Test run · " : ""}
            {run.definition_ref}{" "}
            {cluster && (run.direct ? " · Cluster run" : " · Member alert")}
          </p>
          <p className="break-words text-sm font-semibold">
            {verdict || (pending ? "Awaiting verdict" : "No verdict recorded")}
          </p>
          {typeof title === "string" &&
            (!open || typeof fields.headline !== "string") && (
              <p className="line-clamp-2 break-words text-sm text-muted-foreground">
                {title}
              </p>
            )}
          {cluster && run.member_ids.length > 0 && (
            <p className="truncate font-mono text-xs text-muted-foreground">
              {run.member_ids.length === 1
                ? run.member_ids[0]
                : run.member_ids.length + " member alerts"}
            </p>
          )}
          {run.error?.type && (
            <p className="text-xs text-destructive">{human(run.error.type)}</p>
          )}
          {run.analyses.length > 1 && (
            <p className="text-xs text-muted-foreground">
              {run.analyses.length} linked results
            </p>
          )}
        </div>
        <span
          className={"rounded-full px-2.5 py-1 text-xs font-semibold " + color}
        >
          {status}
        </span>
        <ChevronDown size={16} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <div className="min-w-0 space-y-4 p-4 pt-0">
          {run.analyses.map((a, i) => (
            <Result key={a.analysis_id || i} analysis={a} />
          ))}
          {!run.analyses.length && (
            <p className="text-sm text-muted-foreground">
              No result stored for this run.
            </p>
          )}
          {!readOnly && (
            <WorkflowRunView tenantId={tenantId} runId={run.run_id} embedded />
          )}
        </div>
      )}
    </article>
  );
}

export function InvestigationHistory({
  tenantId,
  kind,
  id,
}: {
  tenantId: string;
  kind: "alerts" | "clusters";
  id: string;
}) {
  const clusterHistory = kind === "clusters";
  const [skip, setSkip] = useState(0),
    [revision, refresh] = useState(0);
  const [data, setData] = useState<{ path: string; page: Page } | null>(null);
  const [error, setError] = useState("");
  const path =
    "/tenants/" +
    encodeURIComponent(tenantId) +
    "/" +
    kind +
    "/" +
    encodeURIComponent(id) +
    "/investigations?skip=" +
    skip +
    "&limit=" +
    PAGE_SIZE;
  const page = data?.path === path ? data.page : null;
  const readOnly = useReadOnly();
  useEffect(() => {
    const controller = new AbortController();
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const page = await workflowRequest<Page>(
          path,
          "GET",
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        failures = 0;
        setError("");
        setData({ path, page });
        if (page.items.some((r) => inProgress(r.state)))
          timer = setTimeout(load, 5000);
      } catch {
        if (controller.signal.aborted) return;
        setError("Analysis history unavailable. Try refreshing.");
        if (++failures <= 3) timer = setTimeout(load, 5000 * failures);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, revision]);
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-between gap-3 p-5">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <GitBranch className="size-5 text-primary" />
            {clusterHistory ? "Analysis history" : "Original analysis"}{" "}
            {clusterHistory && page && (
              <span className="text-sm text-muted-foreground">
                ({page.total})
              </span>
            )}
          </h2>
          <p className="text-xs text-muted-foreground">
            {clusterHistory ? "Newest first · " : ""}Expand a run to inspect its
            results
            {readOnly ? "." : " and pipeline."}
          </p>
        </div>
        <button
          className="rounded-md p-2 hover:bg-muted"
          aria-label="Refresh analysis history"
          onClick={() => refresh((r) => r + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {error && (
        <p role="alert" className="px-5 pb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {!error && !page && <p className="px-5 pb-4 text-sm">Loading runs…</p>}
      {page?.total === 0 && (
        <p className="px-5 pb-4 text-sm text-muted-foreground">
          No linked workflow runs yet.
        </p>
      )}
      {page?.items.map((run) => (
        <RunRow
          key={run.run_id}
          run={run}
          tenantId={tenantId}
          cluster={kind === "clusters"}
        />
      ))}
      {page && page.total > PAGE_SIZE && (
        <div className="flex justify-between border-t p-4 text-sm">
          <button
            className="rounded border px-3 py-1 hover:bg-muted disabled:opacity-50"
            aria-label="Newer runs"
            disabled={!skip}
            onClick={() => setSkip(skip - PAGE_SIZE)}
          >
            Newer
          </button>
          <button
            className="rounded border px-3 py-1 hover:bg-muted disabled:opacity-50"
            aria-label="Older runs"
            disabled={skip + PAGE_SIZE >= page.total}
            onClick={() => setSkip(skip + PAGE_SIZE)}
          >
            Older
          </button>
        </div>
      )}
    </section>
  );
}
