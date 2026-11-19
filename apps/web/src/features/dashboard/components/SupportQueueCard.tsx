import { AlertCircle, LifeBuoy } from "lucide-react";
import { Badge, EmptyState, type BadgeTone } from "@/components/ui";
import { formatDate, humanize } from "@/lib/format";
import type { DashboardCustomerSupport } from "../types";
import { Card, CardHeader } from "./Card";

const priorityTone: Record<string, BadgeTone> = { LOW: "neutral", NORMAL: "blue", HIGH: "amber", CRITICAL: "red" };
const statusTone: Record<string, BadgeTone> = { ESCALATED: "red", WAITING_FOR_CUSTOMER: "amber", REOPENED: "amber", RESOLVED: "green", CLOSED: "neutral" };

export default function SupportQueueCard({ data }: { data: DashboardCustomerSupport }) {
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="p-6 sm:px-8">
        <CardHeader title="Customer service queue" subtitle="Open queries ordered by priority and due date" />
      </div>

      {data.queue.length === 0 ? (
        <EmptyState icon={<LifeBuoy className="size-8" />} title="No open customer queries" description="New and reopened support tickets will appear here." />
      ) : (
        <ul className="divide-y divide-line">
          {data.queue.map((ticket) => {
            const customer = ticket.customer?.businessName || [ticket.customer?.firstName, ticket.customer?.lastName].filter(Boolean).join(" ");
            return (
              <li key={ticket.id} className="flex flex-wrap items-start justify-between gap-3 px-6 py-4 sm:px-8">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{ticket.subject}</p>
                  <p className="mt-0.5 truncate text-sm text-ink-muted">
                    {ticket.reference} · {customer || "Customer not linked"} · {ticket.category}
                    {ticket.branch?.name ? ` · ${ticket.branch.name}` : ""}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
                    {ticket.dueAt && new Date(ticket.dueAt) < new Date() && <AlertCircle className="size-3.5 text-danger" aria-hidden />}
                    Due {formatDate(ticket.dueAt)} · Updated {formatDate(ticket.updatedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={priorityTone[ticket.priority] ?? "neutral"}>{humanize(ticket.priority)}</Badge>
                  <Badge tone={statusTone[ticket.status] ?? "blue"}>{humanize(ticket.status)}</Badge>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
