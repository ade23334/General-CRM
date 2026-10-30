import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Badge, EmptyState, ErrorNotice, Pagination, Panel, PanelHeader, Spinner, type BadgeTone } from "@/components/ui";
import { formatDateTime, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";

const ACTION_LABELS: Record<string, string> = {
  "lms.customer_linked": "Linked to LMS customer",
  "lms.customer_unlinked": "Unlinked from LMS customer",
  "customer.created": "Customer created",
  "customer.updated": "Profile updated",
  "customer.status_changed": "Status changed",
  "customer.tags_changed": "Tags changed",
  "customer.contact_added": "Contact added",
  "customer.contact_updated": "Contact updated",
  "customer.contact_removed": "Contact removed",
  "customer.address_added": "Address added",
  "customer.address_updated": "Address updated",
  "customer.address_removed": "Address removed",
  "customer.identifier_added": "Identity number added",
  "customer.identifier_revealed": "Identity number revealed",
  "customer.identifier_removed": "Identity number removed",
  "lead.converted": "Converted from lead",
  "lead.phase_advanced": "Lead moved to the next phase",
  "lead.phase_reverted": "Lead moved back a phase",
  "opportunity.created": "Opportunity created",
  "opportunity.stage_changed": "Opportunity stage changed",
  "opportunity.won": "Opportunity won",
  "opportunity.lost": "Opportunity lost",
};

/** "customer.identifier_revealed" → "Identity number revealed"; unknown actions get a readable fallback. */
export function actionLabel(action: string) {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const [entity, verb = ""] = action.split(".");
  return `${humanize((entity ?? "").toUpperCase())} ${verb.replace(/_/g, " ")}`.trim();
}

const severityTone: Record<string, BadgeTone> = { INFO: "neutral", WARNING: "amber", HIGH: "red", CRITICAL: "red" };

export default function ActivityTab({ customerId }: { customerId: string }) {
  const trpc = useTRPC();
  const [page, setPage] = useState(1);
  const activity = useQuery(trpc.customers.activity.queryOptions({ id: customerId, page, pageSize: 20 }));

  return (
    <Panel>
      <PanelHeader title="History" description="Every change to this customer, their application and their opportunities." />
      {activity.isPending ? (
        <Spinner />
      ) : activity.isError ? (
        <ErrorNotice error={activity.error} className="m-5" />
      ) : activity.data.items.length === 0 ? (
        <EmptyState icon={<History className="size-8" />} title="No activity yet" />
      ) : (
        <>
          <ol className="divide-y divide-line">
            {activity.data.items.map((e) => (
              <li key={e.id} className="flex items-start gap-4 px-5 py-3">
                <span className="mt-1.5 size-2 shrink-0 rounded-full bg-chart-3" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">
                    {actionLabel(e.action)}
                    {e.entityType !== "Customer" && <span className="ml-2 text-xs font-normal text-ink-muted">on {e.entityType.toLowerCase()}</span>}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {e.actor?.name ?? "System"} · {formatDateTime(e.occurredAt)}
                  </p>
                </div>
                {e.severity !== "INFO" && <Badge tone={severityTone[e.severity]}>{humanize(e.severity)}</Badge>}
              </li>
            ))}
          </ol>
          <Pagination page={activity.data.page} pageSize={activity.data.pageSize} total={activity.data.total} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
