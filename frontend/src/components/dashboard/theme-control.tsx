"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

const options = [
  { value: "light", title: "Light", Icon: Sun },
  { value: "system", title: "System", Icon: Monitor },
  { value: "dark", title: "Dark", Icon: Moon },
] as const;
const subscribe = () => () => {};

export function ThemeControl({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);

  return (
    <div role="group" aria-label="Color theme" className={compact
      ? "flex shrink-0 items-center"
      : "flex items-center rounded-full bg-muted p-0.5"}>
      {options.map(({ value, title, Icon }) => (
        <button
          key={value}
          type="button"
          title={title}
          aria-label={`${title} theme`}
          aria-pressed={mounted && theme === value}
          onClick={() => setTheme(value)}
          className={"grid place-items-center text-muted-foreground hover:text-foreground " +
            (compact
              ? "size-7 rounded-md hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary"
              : "size-9 rounded-full aria-pressed:bg-brand-container aria-pressed:text-on-brand-container")}
        >
          <Icon className="size-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
