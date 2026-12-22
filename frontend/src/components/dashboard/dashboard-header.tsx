"use client";

import { Menu } from "lucide-react";
import { TierXLogo } from "@/components/tierx-logo";
import { useEditorChromeContent } from "./editor-chrome";

export function DashboardHeader({ onMenuClick }: { onMenuClick: () => void }) {
  const editor = useEditorChromeContent();

  return (
    <header
      className={`flex shrink-0 items-center gap-3 border-b border-border bg-surface px-4 lg:px-6 ${editor ? "min-h-[64px] py-2" : "h-14 lg:hidden"}`}
    >
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="rounded-md p-2 text-foreground hover:bg-muted lg:hidden"
      >
        <Menu className="size-5" />
      </button>

      {editor ? (
        <div className="min-w-0 flex-1">{editor}</div>
      ) : (
        <TierXLogo className="h-6 w-auto" />
      )}
    </header>
  );
}
