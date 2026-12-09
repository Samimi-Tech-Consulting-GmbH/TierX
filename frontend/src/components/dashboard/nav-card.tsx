import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface NavCardItem {
  href: string;
  title: string;
  description: string;
  icon: LucideIcon;
}

export function NavCard({ href, title, description, icon: Icon }: NavCardItem) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-lg border bg-card p-5 transition-colors hover:border-primary"
    >
      <span className="flex size-10 items-center justify-center rounded-md bg-brand-container text-on-brand-container">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <h2 className="mt-4 font-semibold">{title}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
      <span className="mt-auto flex items-center gap-2 pt-4 text-sm font-semibold text-primary">
        Open now
        <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}
