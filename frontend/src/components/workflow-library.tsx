"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowUpRight, Plus, Search, Workflow } from "lucide-react";
import { listTenantPage } from "@/lib/api";
import type { TenantDocument } from "@/lib/types";
import { LibraryLayoutControl } from "@/components/library-layout-control";
import { useLibraryLayout, type ResourceLibraryId } from "@/lib/display-preferences";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { isWorkflowThumbnail, thumbnailHeight, thumbnailWidth } from "./workflow-thumbnail";

export const studioButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";
export const studioPrimary = `${studioButton} !border-primary !bg-primary !text-primary-foreground hover:!bg-primary/90`;

export function PublicationTime({ at, version }: { at?: string | null; version?: number }) {
  if (!version) return <>Never</>;
  if (!at || !Number.isFinite(Date.parse(at))) return <>Unavailable</>;
  const date = new Date(at);
  return <time dateTime={at} title={date.toLocaleString(undefined, { timeZoneName: "short" })}>
    {date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
  </time>;
}

function LibraryStatus({ status }: { status: string }) {
  return <Badge variant={status === "Published" ? "success" : "secondary"}>{status}</Badge>;
}

export function ResourceLibrary({
  library,
  title,
  description,
  createLabel,
  onCreate,
  importAction,
  items,
  loading,
  error,
  children,
  navigation,
}: {
  library: ResourceLibraryId;
  title: string;
  description: string;
  createLabel: string;
  onCreate: () => void;
  importAction?: ReactNode;
  items: {
    id: string;
    name: string;
    description: string;
    metadata: string;
    status: string;
    version?: number;
    publishedAt?: string | null;
    thumbnail?: string | null;
    onOpen: () => void;
    actions?: ReactNode;
  }[];
  loading?: boolean;
  error?: string;
  children?: ReactNode;
  navigation?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [layout] = useLibraryLayout(library);
  const filtered = items.filter((item) =>
    `${item.name} ${item.description} ${item.id}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <section className="mx-auto max-w-7xl space-y-7 p-4 md:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        </div>
        <div className="flex items-center gap-2">
        {importAction}
        <button className={studioPrimary} onClick={onCreate}>
          <Plus size={16} />
          {createLabel}
        </button>
        </div>
      </header>
      {navigation}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 p-4 text-sm"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <label className="relative w-full max-w-md">
          <Search
            className="absolute left-3 top-3 text-muted-foreground"
            size={16}
          />
          <input
            aria-label={`Search ${title.toLowerCase()}`}
            placeholder={`Search ${title.toLowerCase()}…`}
            className="h-10 w-full rounded-lg border bg-card pl-10 pr-3 text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!loading && (
          <span className="text-sm text-muted-foreground">
            {filtered.length} {filtered.length === 1 ? "item" : "items"}
          </span>
        )}
        <div className="sm:ml-auto">
          <LibraryLayoutControl library={library} label={`${title} layout`} />
        </div>
      </div>
      {loading ? (
        <p role="status" className="py-20 text-center text-muted-foreground">
          Loading {title.toLowerCase()}…
        </p>
      ) : error && !items.length ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          The library could not be loaded. Refresh to try again.
        </p>
      ) : filtered.length && layout === "table" ? (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table aria-label={title}>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead scope="col" className="px-4">Name</TableHead>
                <TableHead scope="col" className="px-4">Status</TableHead>
                <TableHead scope="col" className="hidden px-4 lg:table-cell">Version</TableHead>
                <TableHead scope="col" className="hidden px-4 lg:table-cell">Last published</TableHead>
                <TableHead scope="col" className="hidden px-4 md:table-cell">Details</TableHead>
                {importAction && <TableHead scope="col" className="w-12">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-normal px-4">
                    <button
                      type="button"
                      onClick={item.onOpen}
                      className="inline-flex min-h-10 items-center gap-2 text-left font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      <span className="break-words [overflow-wrap:anywhere]">{item.name}</span>
                      <ArrowUpRight size={14} className="shrink-0" aria-hidden="true" />
                    </button>
                    {item.description && (
                      <p className="mb-1 line-clamp-1 max-w-prose text-xs text-muted-foreground" title={item.description}>
                        {item.description}
                      </p>
                    )}
                    <p className="mb-1 text-xs text-muted-foreground [overflow-wrap:anywhere] md:hidden">{item.metadata}</p>
                    <p className="text-xs text-muted-foreground lg:hidden">
                      {item.version && `v${item.version} · `}Last published: <PublicationTime at={item.publishedAt} version={item.version} />
                    </p>
                  </TableCell>
                  <TableCell className="px-4"><LibraryStatus status={item.status} /></TableCell>
                  <TableCell className="hidden px-4 lg:table-cell">{item.version ? "v" + item.version : "—"}</TableCell>
                  <TableCell className="hidden px-4 text-xs text-muted-foreground lg:table-cell">
                    <PublicationTime at={item.publishedAt} version={item.version} />
                  </TableCell>
                  <TableCell className="hidden max-w-56 whitespace-normal px-4 text-xs text-muted-foreground [overflow-wrap:anywhere] md:table-cell">
                    {item.metadata}
                  </TableCell>
                  {importAction && <TableCell>{item.actions}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : filtered.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((item) => (
            <div className="relative grid min-w-0" key={item.id}>
            <button
              type="button"
              aria-label={item.name}
              onClick={item.onOpen}
              className="group flex min-h-48 min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-primary"
            >
              {(library === "workflow" || library === "playbook") && (
                isWorkflowThumbnail(item.thumbnail) ? (
                  <Image src={item.thumbnail} alt="" unoptimized width={thumbnailWidth} height={thumbnailHeight}
                    className="aspect-video w-full border-b object-contain" />
                ) : (
                  <span className="flex aspect-video w-full flex-col items-center justify-center gap-2 border-b bg-muted/50 px-3 text-center text-xs text-muted-foreground">
                    <Workflow size={24} aria-hidden="true" />
                    No preview yet · save the draft to generate one
                  </span>
                )
              )}
              <div className="flex w-full flex-1 flex-col p-5">
                <div className="mb-4 flex w-full items-center gap-3">
                  <span className="rounded-lg bg-primary/10 p-2 text-primary">
                    <Workflow size={20} />
                  </span>
                  <span className="ml-auto text-xs text-muted-foreground">{item.version && "v" + item.version}</span>
                  <LibraryStatus status={item.status} />
                  <ArrowUpRight
                    size={16}
                    className="text-muted-foreground group-hover:text-primary"
                  />
                </div>
                <h2 className="font-semibold">{item.name}</h2>
                <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
                  {item.description || "Open to view and configure."}
                </p>
                <p className="mt-auto pt-5 text-xs text-muted-foreground">
                  {item.metadata}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Last published: <PublicationTime at={item.publishedAt} version={item.version} />
                </p>
              </div>
            </button>
            <div className="absolute right-2 top-2">{item.actions}</div>
            </div>
          ))}
        </div>
      ) : (
        <section className="rounded-xl border border-dashed py-16 text-center">
          <Workflow className="mx-auto mb-4 text-muted-foreground" size={30} />
          <h2 className="font-medium">
            {query ? "No matching results" : `No ${title.toLowerCase()} yet`}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {query
              ? "Try another name or clear your search."
              : "Create your first item to get started."}
          </p>
        </section>
      )}
      {children}
    </section>
  );
}

export function EditorBack({
  onClick,
  label,
}: {
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      onClick={onClick}
    >
      <ArrowLeft size={16} />
      {label}
    </button>
  );
}

/** Paged lookup keeps UUIDs out of the normal editing task without truncating tenants. */
export function TenantSelection({
  value,
  onChange,
  multiple = false,
  disabled = false,
  label = "Tenant access",
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [total, setTotal] = useState(0);
  const [rows, setRows] = useState<TenantDocument[]>([]),
    [known, setKnown] = useState<Record<string, string>>({}),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      listTenantPage({ search: query || undefined, skip: page * 25, limit: 25 })
        .then((result) => {
          if (active) {
            setRows(result.items);
            setTotal(result.total);
            setKnown((old) => ({
              ...old,
              ...Object.fromEntries(
                result.items.map((t) => [
                  t.tenant_id,
                  t.display_name || t.name,
                ]),
              ),
            }));
            setError("");
          }
        })
        .catch(() => {
          if (active)
            setError(
              "Tenant lookup unavailable. Existing selection is preserved.",
            );
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page]);
  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-xl border bg-card p-4"
    >
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <label className="block text-xs text-muted-foreground">
        Find a tenant
        <input
          aria-label={`Search ${label.toLowerCase()}`}
          className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm"
          placeholder="Search by name…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-xs text-on-warning-container">
          {error}
        </p>
      )}
      <select
        aria-label={label}
        className="h-10 w-full rounded-lg border bg-background px-2 text-sm"
        value={multiple ? "" : value[0] || ""}
        onChange={(e) => {
          if (e.target.value)
            onChange(
              multiple
                ? [...new Set([...value, e.target.value])]
                : [e.target.value],
            );
        }}
      >
        <option value="">{multiple ? "Add tenant…" : "Select tenant…"}</option>
        {value
          .filter((id) => !rows.some((t) => t.tenant_id === id))
          .map((id) => (
            <option key={id} value={id}>
              {known[id] || `Selected tenant · ${id.slice(0, 8)}`}
            </option>
          ))}
        {rows.map((t) => (
          <option key={t.tenant_id} value={t.tenant_id}>
            {t.display_name || t.name}
          </option>
        ))}
      </select>
      {multiple && (
        <div className="flex flex-wrap gap-2">
          {value.map((id) => (
            <span
              key={id}
              className="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs"
            >
              {known[id] || `Tenant · ${id.slice(0, 8)}`}
              <button
                type="button"
                aria-label={`Remove tenant ${known[id] || id}`}
                onClick={() => onChange(value.filter((v) => v !== id))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {total > 25 && (
        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            className="underline disabled:opacity-40"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous tenants
          </button>
          <span>
            {page + 1} / {Math.ceil(total / 25)}
          </span>
          <button
            type="button"
            className="underline disabled:opacity-40"
            disabled={(page + 1) * 25 >= total}
            onClick={() => setPage(page + 1)}
          >
            Next tenants
          </button>
        </div>
      )}
      {multiple && !value.length && (
        <p className="text-xs text-muted-foreground">
          No tenants authorized yet. Add at least one before publishing.
        </p>
      )}
    </fieldset>
  );
}
