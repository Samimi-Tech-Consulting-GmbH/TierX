"use client";

import { Popover } from "@base-ui/react/popover";
import { CircleAlert, ListChecks, TriangleAlert, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

export type IssuePanel = "preview" | "open" | null;

export function WorkflowIssues({ panel, setPanel, errors, warnings, saveError, download, checklist }: {
  checklist?: ReactNode;
  panel: IssuePanel;
  setPanel: (panel: IssuePanel) => void;
  errors: string[];
  warnings: string[];
  saveError: string;
  download?: ReactNode;
}) {
  useEffect(() => {
    if (panel !== "preview") return;
    const timer = window.setTimeout(() => setPanel(null), 6000);
    return () => window.clearTimeout(timer);
  }, [panel, setPanel]);

  const count = errors.length + Number(!!saveError);
  const label = count + (count === 1 ? " error" : " errors") + ", " +
    warnings.length + (warnings.length === 1 ? " warning" : " warnings");
  return (
    <Popover.Root open={!!panel} onOpenChange={open => setPanel(open ? "open" : null)}>
      <Popover.Trigger openOnHover delay={150} closeDelay={200}
        onFocus={event => {
          if (event.currentTarget.matches(":focus-visible")) setPanel("open");
        }}
        aria-label={"Workflow issues: " + label + (checklist ? ", publication checklist" : "")}
        className="inline-flex h-9 items-center gap-3 rounded-lg border bg-card px-2.5 text-xs font-medium tabular-nums hover:bg-muted">
        <span className={"inline-flex items-center gap-1 " + (count ? "text-destructive" : "text-muted-foreground")}>
          <CircleAlert size={15} />{count}
        </span>
        <span className={"inline-flex items-center gap-1 " + (warnings.length ? "text-on-warning-container" : "text-muted-foreground")}>
          <TriangleAlert size={15} />{warnings.length}
        </span>
        {checklist && <ListChecks size={16} aria-hidden="true" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} className="z-[80]">
          <Popover.Popup initialFocus={false} finalFocus={false}
            onMouseEnter={() => setPanel("open")} onFocus={() => setPanel("open")}
            className="max-h-[min(60vh,var(--available-height))] w-96 max-w-[calc(100vw-2rem)] overflow-auto rounded-xl border bg-popover p-4 text-sm text-popover-foreground shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <Popover.Title className="font-semibold">Workflow issues</Popover.Title>
              <Popover.Close aria-label="Close workflow issues" className="rounded-md p-1 hover:bg-muted"><X size={16} /></Popover.Close>
            </div>
            <p className="mb-2 text-xs text-muted-foreground">{label}</p>
            {!count && !warnings.length && !checklist && <p>No issues reported.</p>}
            {saveError && <div role="alert" className="rounded-lg bg-destructive/10 p-3 break-words">
              <strong>Draft not saved.</strong> {saveError} Your changes are still in this editor. Save again before leaving.
              {download}
            </div>}
            {errors.map(error => <p key={error} className="mt-2 flex gap-2 break-all">
              <CircleAlert className="mt-0.5 shrink-0 text-destructive" size={16} />{error}
            </p>)}
            {!!warnings.length && <div className="mt-3 space-y-2 rounded-lg bg-warning-container p-3 text-on-warning-container">
              <strong>Draft saved. Fix before testing or publishing:</strong>
              {warnings.map(warning => <p key={warning} className="flex gap-2">
                <TriangleAlert size={16} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{warning}</span>
              </p>)}
            </div>}
            {checklist}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
