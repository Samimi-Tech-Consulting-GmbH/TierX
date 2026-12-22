"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import {
  ALL_TENANTS,
  sectionHref,
  useSelectedTenant,
} from "@/lib/selected-tenant";
import { TenantSwitcher } from "@/components/dashboard/tenant-switcher";
import {
  SidebarBrand,
  AccountMenu,
  type AccountSection,
} from "./dashboard/account-menu";
import { UserRole } from "@/lib/types";
import {
  Bell,
  Book,
  Building2,
  Database,
  LayoutDashboard,
  Network,
  LibraryBig,
  Plug,
  ScanSearch,
  Settings,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const GROUPS = ["Analyst", "Configuration", "Operations"] as const;
type NavGroup = (typeof GROUPS)[number];

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  group: NavGroup;
  roles?: UserRole[];
  exact?: boolean;
}

function navItemActive(pathname: string, item: NavItem): boolean {
  const { href, exact } = item;
  if (href === "/dashboard/admin/debug") {
    return (
      pathname.startsWith(`${href}/`) ||
      pathname === href ||
      /^\/dashboard\/[^/]+\/debug(?:\/|$)/.test(pathname)
    );
  }
  if (exact) {
    return pathname === href || pathname === `${href}/`;
  }
  if (href === "/dashboard/admin") {
    return pathname === "/dashboard/admin" || pathname === "/dashboard/admin/";
  }
  if (href === "/dashboard/admin/tenants") {
    return /^\/dashboard\/admin\/tenants(\/[^/]+)?\/?$/.test(pathname);
  }
  if (href.endsWith("/alerts")) {
    return (
      pathname.startsWith(href) ||
      pathname.startsWith("/dashboard/admin/alerts")
    );
  }
  if (href.endsWith("/clusters")) {
    return (
      pathname.startsWith(href) ||
      pathname.startsWith("/dashboard/admin/clusters")
    );
  }
  if (href.endsWith("/schema-registry")) {
    return (
      pathname.startsWith(href) ||
      pathname.startsWith("/dashboard/admin/schema-registry")
    );
  }
  if (href.endsWith("/playbooks")) {
    return (
      pathname.startsWith(href) ||
      pathname.startsWith("/dashboard/admin/playbooks")
    );
  }
  return pathname.startsWith(href);
}

const navItems: NavItem[] = [
  {
    href: "/dashboard/admin/workflows",
    label: "Workflows",
    icon: SlidersHorizontal,
    group: "Operations",
    roles: [UserRole.PLATFORM_ADMIN],
  },
  {
    href: "/dashboard/admin/agents",
    label: "Agents",
    icon: SlidersHorizontal,
    group: "Operations",
    roles: [UserRole.PLATFORM_ADMIN],
  },
  {
    href: "/dashboard/admin",
    label: "Dashboard",
    icon: LayoutDashboard,
    group: "Analyst",
    roles: [UserRole.PLATFORM_ADMIN],
  },
  {
    href: "/dashboard/admin/debug",
    label: "Debug",
    icon: ScanSearch,
    group: "Operations",
    roles: [UserRole.PLATFORM_ADMIN],
  },
];

function accountSections(
  role: UserRole | undefined,
  tenantId: string | null,
): AccountSection[] {
  if (role === UserRole.PLATFORM_ADMIN) {
    return [
      {
        title: "Administration",
        items: [
          tenantId && tenantId !== ALL_TENANTS
            ? {
                href: `/dashboard/admin/tenants/${tenantId}`,
                label: "Tenant details",
                icon: SlidersHorizontal,
              }
            : {
                href: "/dashboard/admin/tenants",
                label: "Tenants",
                icon: Building2,
              },
          { href: "/users", label: "Users", icon: Users },
          {
            href: "/dashboard/admin/settings/platform",
            label: "Platform settings",
            icon: SlidersHorizontal,
          },
        ],
      },
      {
        title: "Tools & AI",
        items: [
          {
            href: "/dashboard/admin/settings/connectors",
            label: "Tools & integrations",
            icon: Plug,
          },
          {
            href: "/dashboard/admin/settings/llm-profiles",
            label: "Model profiles",
            icon: SlidersHorizontal,
          },
          {
            href: "/dashboard/admin/integrations/jira",
            label: "Jira integration",
            icon: Plug,
          },
          {
            href: "/dashboard/admin/integrations/enrichment-actions",
            label: "Enrichment actions",
            icon: Plug,
          },
        ],
      },
    ];
  }

  if (role === UserRole.TENANT_ADMIN && tenantId) {
    return [
      {
        title: "Administration",
        items: [
          {
            href: `/dashboard/${tenantId}/settings`,
            label: "Tenant settings",
            icon: Settings,
          },
          { href: "/users", label: "Users", icon: Users },
        ],
      },
    ];
  }

  return [];
}

function tenantNavItems(
  tenantId: string,
  isPlatformAdmin: boolean,
  readOnly = false,
): NavItem[] {
  if (readOnly) {
    return [
      {
        href: sectionHref("alerts", tenantId, false),
        label: "Alerts",
        icon: Bell,
        group: "Analyst",
      },
      {
        href: sectionHref("clusters", tenantId, false),
        label: "Clusters",
        icon: Network,
        group: "Analyst",
      },
    ];
  }
  return [
    ...(isPlatformAdmin
      ? []
      : [
          {
            href: `/dashboard/${tenantId}/debug`,
            label: "Debug",
            icon: ScanSearch,
            group: "Operations" as NavGroup,
          },
          {
            href: `/dashboard/${tenantId}`,
            label: "Dashboard",
            icon: LayoutDashboard,
            group: "Analyst" as NavGroup,
            exact: true,
          },
        ]),
    {
      href: sectionHref("alerts", tenantId, isPlatformAdmin),
      label: "Alerts",
      icon: Bell,
      group: "Analyst",
    },
    {
      href: sectionHref("clusters", tenantId, isPlatformAdmin),
      label: "Clusters",
      icon: Network,
      group: "Analyst",
    },
    {
      href: sectionHref("schema-registry", tenantId, isPlatformAdmin),
      label: "Schema Registry",
      icon: Database,
      group: "Configuration",
    },
    {
      href: isPlatformAdmin
        ? "/dashboard/admin/playbooks"
        : sectionHref("playbooks", tenantId, false),
      label: "Playbooks",
      icon: Book,
      group: "Configuration",
    },
    {
      href: sectionHref("knowledge-base", tenantId, isPlatformAdmin),
      label: "Knowledge Base",
      icon: LibraryBig,
      group: "Configuration",
    },
  ];
}

const ROW =
  "flex min-h-11 items-center gap-3 rounded-full px-3 text-[15px] transition-colors";

export function Sidebar({
  className,
  onNavigate,
}: {
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { selectedTenantId } = useSelectedTenant();
  const role = user?.role as UserRole | undefined;
  const isPlatformAdmin = role === UserRole.PLATFORM_ADMIN;

  const isTenantUser =
    !!user?.tenant_id &&
    !isPlatformAdmin &&
    (
      [
        UserRole.TENANT_ADMIN,
        UserRole.TENANT_OPERATOR,
        UserRole.TENANT_VIEWER,
      ] as UserRole[]
    ).includes(role as UserRole);

  const scopedTenantId = isPlatformAdmin
    ? selectedTenantId
    : isTenantUser
      ? user.tenant_id
      : null;

  const items = [
    ...navItems.filter(
      (item) => !item.roles || item.roles.includes(role as UserRole),
    ),
    ...(scopedTenantId
      ? tenantNavItems(
          scopedTenantId,
          isPlatformAdmin,
          role === UserRole.TENANT_VIEWER,
        )
      : []),
  ];

  const groups = GROUPS.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((entry) => entry.items.length > 0);

  return (
    <aside
      className={cn(
        "flex flex-col bg-sidebar text-sidebar-foreground",
        className,
      )}
    >
      <div className="shrink-0 px-4 pt-4">
        <SidebarBrand />
        <div className="border-b border-border pb-4">
          <TenantSwitcher onNavigate={onNavigate} placement="down" />
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-5">
        {groups.map(({ group, items: groupItems }) => (
          <div key={group}>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              {group}
            </p>
            <div className="space-y-1">
              {groupItems.map((item) => {
                const active = navItemActive(pathname, item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      ROW,
                      active
                        ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
                        : "text-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="size-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Padding sits outside the rule so it stops short of the sidebar edges. */}
      <div className="shrink-0 px-4 pb-3">
        <AccountMenu
          sections={accountSections(role, scopedTenantId)}
          onNavigate={onNavigate}
        />
      </div>
    </aside>
  );
}
