import { Link } from "react-router-dom";
import { ClipboardCheck, FileSearch } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui";
import { formatDate, humanize } from "@/lib/format";
import type { DashboardCreditReview } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

export default function CreditReviewCard({ data }: { data: DashboardCreditReview }) {
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="p-6 sm:px-8">
        <CardHeader
          title="Prospects for review"
          subtitle="Qualification and conversion cases, most recently updated first"
          action={<CardLink to="/leads">View leads</CardLink>}
        />
      </div>

      {data.cases.length === 0 ? (
        <EmptyState icon={<ClipboardCheck className="size-8" />} title="Review queue is clear" description="Cases entering qualification or conversion will appear here." />
      ) : (
        <ul className="divide-y divide-line">
          {data.cases.map((lead) => (
            <li key={lead.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 sm:px-8">
              <div className="min-w-0">
                <Link to={`/leads/${lead.id}`} className="font-medium text-link hover:text-navy hover:underline">
                  {lead.businessName || `${lead.firstName} ${lead.lastName}`}
                </Link>
                <p className="mt-0.5 truncate text-sm text-ink-muted">
                  {lead.reference} · {lead.service?.name ?? "Service not selected"} · {lead.branch.name}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={lead.status === "QUALIFIED" ? "green" : "amber"}>{humanize(lead.status)}</Badge>
                <span className="flex items-center gap-1.5 whitespace-nowrap text-sm text-ink-muted">
                  <FileSearch className="size-4" aria-hidden /> Updated {formatDate(lead.updatedAt)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
