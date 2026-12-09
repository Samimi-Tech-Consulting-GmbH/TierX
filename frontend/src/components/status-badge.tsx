import { Badge } from "@/components/ui/badge";
import { TenantStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const statusConfig: Record<
  TenantStatus,
  { label: string; className: string }
> = {
  [TenantStatus.ONBOARDING]: {
    label: "Onboarding",
    className: "bg-muted text-muted-foreground",
  },
  [TenantStatus.ACTIVE]: {
    label: "Active",
    className: "bg-success-container text-on-success-container",
  },
  [TenantStatus.SUSPENDED]: {
    label: "Suspended",
    className: "bg-warning-container text-on-warning-container",
  },
  [TenantStatus.DELETED]: {
    label: "Deleted",
    className: "bg-danger-container text-on-danger-container",
  },
};

export function StatusBadge({ status }: { status: TenantStatus }) {
  const config = statusConfig[status];
  return (
    <Badge variant="secondary" className={cn("font-medium", config.className)}>
      {config.label}
    </Badge>
  );
}
