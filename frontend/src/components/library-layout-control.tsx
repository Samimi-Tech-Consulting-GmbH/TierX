"use client";

import { LayoutGrid, List } from "lucide-react";
import { toast } from "sonner";
import { useLibraryLayout, type ResourceLibraryId } from "@/lib/display-preferences";

export function LibraryLayoutControl({
  library,
  label,
}: {
  library: ResourceLibraryId;
  label: string;
}) {
  const [layout, setLayout] = useLibraryLayout(library);

  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-md bg-muted p-1">
      {([
        ["table", "Table", List],
        ["grid", "Grid", LayoutGrid],
      ] as const).map(([value, name, Icon]) => (
        <button
          key={value}
          type="button"
          aria-pressed={layout === value}
          onClick={() => {
            if (!setLayout(value)) toast.error("Your browser could not save this display preference.");
          }}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-brand-container aria-pressed:font-semibold aria-pressed:text-on-brand-container"
        >
          <Icon className="size-4" aria-hidden="true" />
          {name}
        </button>
      ))}
    </div>
  );
}
