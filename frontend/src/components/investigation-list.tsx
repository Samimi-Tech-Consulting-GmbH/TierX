"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, RefreshCw, Search } from "lucide-react";
import { workflowRequest } from "@/lib/workflows";
import { formatLocaleDateTime } from "@/lib/datetime";
import {
  TIME_RANGES,
  severityFromValue,
  statusTone,
  alertTypeLabel,
} from "@/lib/alert-display";
import { useSelection } from "./workflow-launch";
import { useReadOnly } from "@/lib/read-only";

type Item = {
  tenant_id: string;
  tenant_name?: string;
  at: string;
  cluster_id: string;
  alert_id: string;
  title?: string;
  alert_type?: string;
  name?: string;
  manual?: boolean;
  correlation_group?: string;
  alert_count: number;
  source_system?: string;
  count: number;
  outcome?: string;
  level?: string;
  status: string;
};
type Page = { items: Item[]; total: number };
const field = "rounded-lg border bg-background px-3 py-2 text-sm min-w-0";
export function clusterName(
  row: Pick<Item, "name" | "alert_count" | "correlation_group" | "cluster_id">,
) {
  return (
    row.name ||
    (row.correlation_group ||
      (row.alert_count === 1 ? "Single alert" : "Correlation")) +
      " · " +
      row.cluster_id.slice(0, 8)
  );
}
export function InvestigationList({
  kind,
  tenant,
  base,
}: {
  kind: "alerts" | "clusters";
  tenant: string | null;
  base?: string;
}) {
  const params = useSearchParams(),
    router = useRouter();
  const cluster = kind === "clusters",
    readOnly = useReadOnly();
  const [rev, refresh] = useState(0);
  const workflow = useSelection(kind, tenant, () => refresh((r) => r + 1));
  const [data, setData] = useState<{ path: string; page: Page } | null>(null);
  const [error, setError] = useState("");
  const query = new URLSearchParams();
  for (const k of [
    "q",
    "severity",
    "status",
    "verdict",
    cluster ? "manual" : "source",
  ])
    if (params.get(k)) query.set(k, params.get(k)!);
  const since = params.get("since") || "all";
  const limit = Number(params.get("limit")) || 25,
    offset = Number(params.get("skip")) || 0;
  query.set("limit", String(limit));
  query.set("skip", String(offset));
  const path =
    "/tenants/" +
    encodeURIComponent(tenant || "_all") +
    "/investigation-list/" +
    kind +
    "?" +
    query;
  const page = data?.path === path ? data.page : null;
  useEffect(() => {
    const controller = new AbortController();
    const hours = TIME_RANGES.find((t) => t.value === since)?.hours;
    const suffix = hours
      ? "&after=" +
        encodeURIComponent(new Date(Date.now() - hours * 3600000).toISOString())
      : "";
    workflowRequest<Page>(path + suffix, "GET", undefined, controller.signal)
      .then((p) => {
        if (!controller.signal.aborted) {
          setData({ path, page: p });
          setError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Unable to load " + kind + ". Please retry.");
      });
    return () => controller.abort();
  }, [path, since, rev, kind]);
  function change(k: string, v: string) {
    const next = new URLSearchParams(params.toString());
    if (k !== "skip") next.delete("skip");
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace("?" + next, { scroll: false });
  }
  const headers = cluster
    ? [
        "Last activity",
        "Cluster",
        "Type",
        "Alerts",
        "Severity",
        "Analyses",
        "Latest verdict",
        "Status",
      ]
    : [
        "Received",
        "Alert",
        "Source",
        "Severity",
        "Original verdict",
        "Clusters",
        "Status",
      ];
  return (
    <section className="space-y-3">
      <form
        key={params.toString()}
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = new URLSearchParams();
          for (const [k, v] of new FormData(event.currentTarget))
            if (String(v).trim()) next.set(k, String(v).trim());
          if (params.has("limit")) next.set("limit", String(limit));
          router.replace("?" + next, { scroll: false });
        }}
      >
        <label className={field + " flex flex-1 items-center gap-2 basis-48"}>
          <Search size={16} />
          <input
            aria-label="Search"
            className="min-w-0 flex-1 bg-transparent"
            name="q"
            maxLength={160}
            defaultValue={params.get("q") || ""}
            placeholder={"Search " + kind + "…"}
          />
        </label>
        {cluster ? (
          <select
            className={field}
            name="manual"
            aria-label="Type"
            defaultValue={params.get("manual") || ""}
          >
            <option value="">All types</option>
            <option value="true">Manual</option>
            <option value="false">Automatic</option>
          </select>
        ) : (
          <input
            className={field + " w-28"}
            name="source"
            placeholder="Source"
            aria-label="Source"
            defaultValue={params.get("source") || ""}
          />
        )}
        <select
          className={field}
          aria-label="Severity"
          name="severity"
          defaultValue={params.get("severity") || ""}
        >
          <option value="">Severity</option>
          {["Critical", "High", "Medium", "Low", "Unknown"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        {["verdict", "status"].map((k) => (
          <input
            key={k}
            className={field + " w-32"}
            name={k}
            placeholder={alertTypeLabel(k)}
            aria-label={alertTypeLabel(k)}
            defaultValue={params.get(k) || ""}
          />
        ))}
        <select
          className={field}
          aria-label="Date"
          name="since"
          defaultValue={since}
        >
          {TIME_RANGES.map((t) => (
            <option value={t.value} key={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          Apply
        </button>
        <button
          type="button"
          className="text-sm text-muted-foreground"
          onClick={() => router.replace("?")}
        >
          Reset
        </button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex items-center gap-2">
          <button
            aria-label="Refresh list"
            onClick={() => refresh((r) => r + 1)}
          >
            <RefreshCw size={15} />
          </button>
          {page ? page.total + " " + kind : "Loading…"}
        </div>
        {workflow.button}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="bg-muted/50 text-xs font-medium text-muted-foreground">
              <tr>
                {!readOnly && (
                  <th className="w-9">
                    <span className="sr-only">Select</span>
                  </th>
                )}
                {headers.map((h) => (
                  <th key={h} className="px-3 py-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {page?.items.map((r) => {
                const id = cluster ? r.cluster_id : r.alert_id;
                const href =
                  (base ||
                    "/dashboard/admin/tenants/" +
                      encodeURIComponent(r.tenant_id) +
                      "/" +
                      kind) +
                  "/" +
                  encodeURIComponent(id);
                const sev = severityFromValue(r.level);
                const name = cluster
                  ? clusterName(r)
                  : (typeof r.title === "string" && r.title) ||
                    alertTypeLabel(r.alert_type);
                const level = (
                  <td className={"px-3 font-medium " + sev.className}>
                    {sev.label}
                  </td>
                );
                const verdict = (
                  <td
                    className="max-w-56 truncate px-3"
                    title={typeof r.outcome === "string" ? r.outcome : ""}
                  >
                    {typeof r.outcome === "string"
                      ? alertTypeLabel(r.outcome.toLowerCase())
                      : "—"}
                  </td>
                );
                return (
                  <tr
                    key={r.tenant_id + ":" + id}
                    className="hover:bg-muted/40"
                  >
                    {!readOnly && (
                      <td className="pl-2">
                        {workflow.checkbox(id, r.tenant_id)}
                      </td>
                    )}
                    <td className="px-3 py-3 text-xs tabular-nums text-muted-foreground">
                      {formatLocaleDateTime(r.at)}
                    </td>
                    <td className="max-w-72 px-3 py-3">
                      <Link
                        className="block truncate font-semibold hover:text-primary"
                        href={href}
                      >
                        {name}
                      </Link>
                      <Link
                        href={href}
                        title={id}
                        className="block truncate font-mono text-xs text-muted-foreground"
                      >
                        {id.slice(0, 10)}
                      </Link>
                      {r.tenant_name && <small>{r.tenant_name}</small>}
                    </td>
                    <td className="px-3">
                      {cluster
                        ? r.manual
                          ? "Manual"
                          : "Automatic"
                        : r.source_system}
                    </td>
                    {cluster && <td className="px-3">{r.alert_count}</td>}
                    {level}
                    {!cluster && verdict}
                    <td className="px-3 tabular-nums">{r.count}</td>
                    {cluster && verdict}
                    <td className="px-3">
                      <Link
                        href={href}
                        className="flex items-center gap-2 text-xs font-semibold"
                      >
                        <span
                          className={
                            "size-2 rounded-full " + statusTone(r.status)
                          }
                        />
                        {alertTypeLabel(r.status?.toLowerCase())}
                        <ChevronRight size={14} />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {page && !page.items.length && (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No matching {kind}.
            </p>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-4 text-sm">
        <select
          aria-label="Rows per page"
          className={field}
          value={limit}
          onChange={(e) => change("limit", e.target.value)}
        >
          {[10, 25, 50, 100].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <button
          disabled={!offset}
          className="disabled:opacity-40"
          onClick={() => change("skip", String(Math.max(0, offset - limit)))}
        >
          Previous
        </button>
        <span>Page {1 + Math.floor(offset / limit)}</span>
        <button
          className="disabled:opacity-40"
          disabled={!page || offset + limit >= page.total}
          onClick={() => change("skip", String(offset + limit))}
        >
          Next
        </button>
      </div>
    </section>
  );
}
