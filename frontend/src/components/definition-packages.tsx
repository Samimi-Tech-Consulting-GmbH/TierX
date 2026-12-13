"use client";

import { useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Import } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { workflowRequest, WorkflowRequestError } from "@/lib/workflows";
import {
  studioButton,
  studioPrimary,
  TenantSelection,
} from "./workflow-library";
import type { Definition } from "./workflow-studio";

const base = "/admin/workflow-definitions";
const input = "mt-1 block w-full rounded-lg border bg-background px-3 py-2";
const steps = ["Upload", "Dependencies", "Resources", "Review"];
type Target = { kind: string; code: string; revision?: number };
type Preview = {
  actions: (Target & {
    source: string;
    action: string;
    local?: object;
    incoming?: object;
  })[];
  resources: Record<string, { choices: string[]; nodes: string[] }>;
  missing: string[];
  root: Target;
  token: string;
};
type Props = {
  kind: Definition["kind"];
  source?: Definition;
  items: Definition[];
  revision?: number;
  disabled?: boolean;
  onOpen?: () => void;
  onDelete?: () => void;
  onCreated: (row: Definition, checklist: string[]) => void;
};

export function PackageActions(props: Props) {
  const [mode, setMode] = useState("");
  const { source, kind, revision, disabled, onOpen, onDelete } = props;
  if (kind === "agent") return null;
  const item =
    "cursor-pointer rounded px-3 py-2 text-sm data-highlighted:bg-muted";
  return (
    <>
      {source ? (
        <Menu.Root>
          <Menu.Trigger
            disabled={disabled}
            title={disabled ? "Save changes first" : "More actions"}
            aria-label={
              "Actions for " +
              source.code +
              (revision ? " version " + revision : "")
            }
            className={studioButton}
          >
            <Ellipsis size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4} className="z-[80]">
              <Menu.Popup className="min-w-40 rounded-lg border bg-popover p-1 shadow-lg">
                {onOpen && (
                  <Menu.Item className={item} onClick={onOpen}>
                    Open
                  </Menu.Item>
                )}
                <Menu.Item
                  className={item}
                  onClick={() => setMode("Duplicate")}
                >
                  Duplicate
                </Menu.Item>
                <Menu.Item className={item} onClick={() => setMode("Export")}>
                  Export
                </Menu.Item>
                {onDelete && (
                  <Menu.Item
                    className={item + " text-destructive"}
                    onClick={onDelete}
                  >
                    Delete
                  </Menu.Item>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      ) : (
        <button className={studioButton} onClick={() => setMode("Import")}>
          <Import size={16} /> Import
        </button>
      )}
      {mode && (
        <TransferDialog {...props} mode={mode} close={() => setMode("")} />
      )}
    </>
  );
}

function copyCode(source: Definition | undefined, items: Definition[]) {
  if (!source) return "";
  const codes = new Set(
    items.filter((r) => r.kind === source.kind).map((r) => r.code),
  );
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "-copy" : "-copy-" + n;
    const code = source.code.slice(0, 64 - suffix.length) + suffix;
    if (!codes.has(code)) return code;
  }
}

function TransferDialog({
  kind,
  source,
  revision,
  items,
  mode,
  close,
  onCreated,
}: Props & { mode: string; close: () => void }) {
  const [name, setName] = useState(
    source ? ("Copy of " + source.name).slice(0, 128) : "",
  );
  const [code, setCode] = useState(() => copyCode(source, items));
  const [tenants, setTenants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File>();
  const [raw, setRaw] = useState("");
  const [version, setVersion] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const importing = mode === "Import",
    exporting = mode === "Export";
  const request = (text: string) => ({
    package: text,
    tenant_ids: tenants,
    mappings,
    ...(step ? { name, code } : {}),
  });

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (source) {
        const path = base + "/" + source.kind + "/" + source.code;
        const from = revision
          ? { revision }
          : { draft_version: source.draft_version };
        if (exporting) {
          // Keep the original JSON bytes: JS number round trips can change a checksum.
          const text = await workflowRequest<string>(
            path + "/export",
            "POST",
            { ...from, tenant_id: tenants[0] },
            undefined,
            true,
          );
          const url = URL.createObjectURL(
            new Blob([text], { type: "application/json" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = source.code + ".tierx.json";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } else {
          onCreated(
            await workflowRequest<Definition>(path + "/duplicate", "POST", {
              ...from,
              name,
              code,
              tenant_ids: tenants,
            }),
            [],
          );
        }
        close();
        return;
      }
      if (step === 3 && preview) {
        const result = await workflowRequest<Definition>(
          base + "/import/commit",
          "POST",
          { ...request(raw), token: preview.token },
        );
        onCreated(
          result,
          preview.actions
            .filter((a) => !a.revision)
            .map((a) => a.kind + ": " + a.code),
        );
        close();
        return;
      }
      if (!step && (!file || file.size > 24 * 1024 * 1024))
        throw Error("Choose a TierX JSON file up to 24 MiB.");
      const text = step ? raw : await file!.text();
      if (!step) {
        const parsed = JSON.parse(text);
        const root = parsed.definitions?.find(
          (d: Definition) =>
            d.kind === kind &&
            parsed.root ===
              kind +
                ":" +
                d.code +
                "@" +
                (d.revision ?? "draft-" + d.draft_version),
        );
        if (!root || !parsed.root?.startsWith(kind + ":"))
          throw Error("Choose a " + kind + " package for this library.");
        setVersion(String(parsed.tierx_version));
        setName(String(root.name));
        setRaw(text);
      }
      const result = await workflowRequest<Preview>(
        base + "/import/preview",
        "POST",
        request(text),
      );
      if (!step) setCode(result.root.code);
      setPreview(result);
      setStep(step + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Transfer failed");
      if (step === 3 && e instanceof WorkflowRequestError && e.status === 409)
        setStep(1);
    } finally {
      setBusy(false);
    }
  }
  const created =
    preview?.actions.filter((a) => a.action === "create").length ?? 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="z-[90] max-h-[88dvh] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy}
      >
        <DialogTitle>
          {mode} {kind}
        </DialogTitle>
        <DialogDescription>
          {importing
            ? "Creates drafts only. Existing definitions and grants are never changed."
            : source?.name +
              " · " +
              (revision ? "Published v" + revision : "Saved draft")}
        </DialogDescription>
        {importing && (
          <ol className="flex flex-wrap gap-4 border-b pb-3">
            {steps.map((s, i) => (
              <li
                key={s}
                aria-current={i === step ? "step" : undefined}
                className={
                  i === step
                    ? "font-semibold text-primary"
                    : "text-muted-foreground"
                }
              >
                {i + 1}. {s}
              </li>
            ))}
          </ol>
        )}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {exporting && (
            <>
              <p>
                Includes all nested playbooks and agents. Review authored
                prompts and literal values before sharing. Integration
                credentials and tenant grants are not included.
              </p>
              {revision && (
                <TenantSelection
                  label="Source tenant (optional for identical snapshots)"
                  value={tenants}
                  onChange={setTenants}
                />
              )}
            </>
          )}
          {importing && !step && (
            <label
              className="block rounded-xl border border-dashed p-8 text-center"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!busy) setFile(e.dataTransfer.files[0]);
              }}
            >
              {file?.name || "Drop a .tierx.json file here or choose a file"}
              <input
                type="file"
                accept=".json,application/json"
                className={input}
                onChange={(e) => setFile(e.target.files?.[0])}
              />
            </label>
          )}
          {(mode === "Duplicate" || step === 1) && (
            <>
              {importing && (
                <p>
                  TierX {version} · {kind} · {preview!.actions.length - 1}{" "}
                  dependencies
                </p>
              )}
              <label className="block">
                Name
                <input
                  className={input}
                  value={name}
                  maxLength={128}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="block">
                New immutable code
                <input
                  className={input}
                  value={code}
                  maxLength={64}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <TenantSelection
                multiple
                value={tenants}
                onChange={(ids) => {
                  setTenants(ids);
                  setMappings({});
                }}
              />
              {!importing && (
                <p>
                  References stay shared. The copy has no history or entry
                  credentials.
                </p>
              )}
            </>
          )}
          {preview && step === 2 && (
            <>
              <p>
                Map required resources. Missing resources must be configured
                before publishing.
              </p>
              {!Object.keys(preview.resources).length && (
                <p>No external resources required.</p>
              )}
              {Object.entries(preview.resources).map(([ref, r], index) => {
                const current = mappings[ref] ?? ref;
                return (
                  <div key={ref} className="rounded-lg border p-3">
                    <label>
                      {ref} ·{" "}
                      {r.choices.includes(current) ? "Available" : "Missing"}
                      <input
                        className={input}
                        list={"resource-" + index}
                        value={current}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) =>
                          setMappings({ ...mappings, [ref]: e.target.value })
                        }
                        onBlur={() => {
                          if (!current || current === ref) {
                            const next = { ...mappings };
                            delete next[ref];
                            setMappings(next);
                          }
                        }}
                      />
                    </label>
                    <datalist id={"resource-" + index}>
                      {r.choices.map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      {r.nodes.join(", ")}
                    </p>
                  </div>
                );
              })}
            </>
          )}
          {preview && (step === 1 || step === 3) && (
            <>
              {step === 3 && (
                <p>
                  {name} · {created} new drafts ·{" "}
                  {preview.actions.length - created} reused ·{" "}
                  {preview.missing.length} unresolved · {tenants.length} tenants
                </p>
              )}
              {step === 3 &&
                preview.missing.map((ref) => (
                  <p key={ref}>
                    Missing: {ref} · {preview.resources[ref].nodes.join(", ")}
                  </p>
                ))}
              <ol className="divide-y">
                {preview.actions.map((a) => (
                  <li className="break-all py-2" key={a.source}>
                    {a.source} → {a.action === "reuse" ? "Reuse" : "Create"}{" "}
                    {a.source === preview.actions.at(-1)?.source
                      ? code
                      : a.code}{" "}
                    {a.revision ? "v" + a.revision : "(draft)"}
                    {a.local && (
                      <details>
                        <summary>Compare configurations</summary>
                        <div className="grid gap-3 md:grid-cols-2">
                          {[a.local, a.incoming].map((c, i) => (
                            <div key={i}>
                              {i ? "Incoming" : "Local"}
                              <pre className="max-h-64 overflow-auto bg-muted p-2 text-xs">
                                {JSON.stringify(c, null, 2)}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            className={studioButton}
            disabled={busy}
            onClick={() => {
              if (step) {
                setStep(step - 1);
                setError("");
                if (step === 1) {
                  setMappings({});
                  setTenants([]);
                }
              } else close();
            }}
          >
            {step ? "Back" : "Cancel"}
          </button>
          <button
            className={studioPrimary}
            disabled={
              busy ||
              (importing && !step && !file) ||
              ((step === 1 || mode === "Duplicate") && (!code || !name.trim()))
            }
            onClick={submit}
          >
            {busy
              ? "Working…"
              : importing
                ? ["Validate package", "Next", "Review", "Import drafts"][step]
                : exporting
                  ? "Download JSON"
                  : "Duplicate"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
