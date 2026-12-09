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

export function ThemeControl() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);

  return (
    <div role="group" aria-label="Color theme" className="flex items-center rounded-full bg-muted p-0.5">
      {options.map(({ value, title, Icon }) => (
        <button
          key={value}
          type="button"
          title={title}
          aria-label={`${title} theme`}
          aria-pressed={mounted && theme === value}
          onClick={() => setTheme(value)}
          className="grid size-9 place-items-center rounded-full text-muted-foreground hover:text-foreground aria-pressed:bg-brand-container aria-pressed:text-on-brand-container"
        >
          <Icon className="size-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
