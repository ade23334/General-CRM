import { Badge } from "@/components/ui";
import { formatDate } from "@/lib/format";

export interface PermissionSourceView {
  kind: "EMPLOYEE_TYPE" | "GROUP" | "GRANT" | "DENY";
  name: string | null;
  reason: string | null;
  expiresAt: Date | string | null;
  grantedBy: string | null;
}

/** Chips explaining where a permission comes from. */
export function PermissionSourceChips({ sources }: { sources: PermissionSourceView[] }) {
  if (!sources.length) return <span className="text-xs text-ink-muted">Not given by any type, group or exception</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {sources.map((s, i) => {
        const until = s.expiresAt ? ` until ${formatDate(s.expiresAt)}` : "";
        const by = s.grantedBy ? ` by ${s.grantedBy}` : "";
        switch (s.kind) {
          case "EMPLOYEE_TYPE":
            return (
              <Badge key={i} tone="blue">
                Type: {s.name}
              </Badge>
            );
          case "GROUP":
            return (
              <Badge key={i} tone="neutral">
                Group: {s.name}
              </Badge>
            );
          case "GRANT":
            return (
              <Badge key={i} tone="green" className="max-w-full" >
                <span title={`${s.reason ?? ""}${by}`}>Granted individually{until}</span>
              </Badge>
            );
          case "DENY":
            return (
              <Badge key={i} tone="red">
                <span title={`${s.reason ?? ""}${by}`}>Denied individually{until}</span>
              </Badge>
            );
        }
      })}
    </span>
  );
}
