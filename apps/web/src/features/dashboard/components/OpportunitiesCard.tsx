import { Link } from "react-router-dom";
import { Briefcase, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge, EmptyState, type BadgeTone } from "@/components/ui";
import { formatDate, formatMoney, initials } from "@/lib/format";
import type { DashboardOpportunities } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

// Later stages get warmer colours so deals close to signing stand out.
function stageTone(stage: string, stages: string[]): BadgeTone {
  const i = stages.indexOf(stage);
  if (i === stages.length - 1) return "green";
  if (i === stages.length - 2) return "amber";
  return "blue";
}

const shortName = (name: string) => {
  const [first, last] = name.split(" ");
  return last ? `${first} ${last[0]}.` : name;
};

export default function OpportunitiesCard({
  data,
  currency,
  onPage,
  isPersonal = false,
}: {
  data: DashboardOpportunities;
  currency: string;
  onPage: (page: number) => void;
  isPersonal?: boolean;
}) {
  const { items, total, page, pageSize } = data.recent;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const stages = data.pipeline.map((s) => s.stage);

  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="p-6 sm:px-8">
        <CardHeader
          title={isPersonal ? "My upcoming opportunities" : "Upcoming opportunities"}
          subtitle={isPersonal ? "Your open deals, ordered by expected close date" : "Open deals, ordered by expected close date"}
          action={<CardLink to="/opportunities?view=list">View all</CardLink>}
        />
      </div>

      {items.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-8" />} title="No open opportunities" description="Convert a qualified lead or create an opportunity to see it here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[15px]">
            <thead className="border-y border-line bg-[#f6f8fb] text-sm text-ink-muted">
              <tr>
                <th className="py-3 pl-6 font-medium sm:pl-8">Opportunity</th>
                <th className="py-3 font-medium">Stage</th>
                <th className="py-3 font-medium">Value</th>
                <th className="py-3 font-medium">Owner</th>
                <th className="py-3 pr-6 font-medium sm:pr-8">Close date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((o) => (
                <tr key={o.id} className="hover:bg-surface/60">
                  <td className="py-4 pl-6 sm:pl-8">
                    <Link to={`/opportunities/${o.id}`} className="font-medium text-link hover:text-navy hover:underline">
                      {o.customer?.name ?? o.lead?.name ?? o.name}
                    </Link>
                    <p className="text-sm text-ink-muted">{o.service?.name ?? o.name}</p>
                  </td>
                  <td className="py-4">
                    <Badge tone={stageTone(o.stage, stages)}>{o.stage}</Badge>
                  </td>
                  <td className="py-4 tabular-nums text-ink">{formatMoney(o.estimatedValue, o.currency ?? currency)}</td>
                  <td className="py-4">
                    {o.owner ? (
                      <span className="flex items-center gap-2.5 text-ink-muted">
                        <span className="grid size-8 place-items-center rounded-full bg-brand-tint text-xs font-semibold text-navy">{initials(o.owner.name)}</span>
                        {shortName(o.owner.name)}
                      </span>
                    ) : (
                      <span className="text-ink-muted">Unassigned</span>
                    )}
                  </td>
                  <td className="py-4 pr-6 text-ink-muted sm:pr-8">{o.expectedCloseAt ? formatDate(o.expectedCloseAt) : "Not set"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-auto flex items-center justify-between border-t border-line px-6 py-4 text-sm text-ink-muted sm:px-8">
        <p>
          Showing {items.length} of {total} open opportunit{total === 1 ? "y" : "ies"}
        </p>
        <div className="flex items-center gap-3">
          <button
            onClick={() => onPage(page - 1)}
            disabled={page <= 1}
            className="grid size-7 place-items-center rounded hover:bg-surface disabled:opacity-40"
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-ink">
            {page} of {pages}
          </span>
          <button
            onClick={() => onPage(page + 1)}
            disabled={page >= pages}
            className="grid size-7 place-items-center rounded hover:bg-surface disabled:opacity-40"
            aria-label="Next page"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </Card>
  );
}
