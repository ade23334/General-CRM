import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney, initials, shortName } from "../format";
import { opportunityTotals, recentOpportunities, type Stage } from "../mock-data";
import { Card, CardHeader, CardLink } from "./Card";

const stageStyle: Record<Stage, string> = {
  Qualified: "bg-brand-tint text-heading",
  Discovery: "bg-brand-tint text-heading",
  Proposal: "bg-brand-tint text-heading",
  Negotiation: "bg-[#fdf1e1] text-[#8a5a0b]",
  Contract: "bg-[#e3f4ed] text-positive",
};

export default function OpportunitiesCard() {
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="p-6 sm:px-8">
        <CardHeader
          title="Recent opportunities"
          subtitle="Your latest deals, ordered by expected close date"
          action={<CardLink to="/opportunities">View all</CardLink>}
        />
      </div>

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
            {recentOpportunities.map((o) => (
              <tr key={o.id} className="hover:bg-surface/60">
                <td className="py-4 pl-6 sm:pl-8">
                  <Link to={`/opportunities/${o.id}`} className="font-medium text-link hover:text-navy hover:underline">
                    {o.customer}
                  </Link>
                  <p className="text-sm text-ink-muted">{o.product}</p>
                </td>
                <td className="py-4">
                  <span className={cn("rounded-md px-3 py-1 text-sm", stageStyle[o.stage])}>{o.stage}</span>
                </td>
                <td className="py-4 tabular-nums text-ink">{formatMoney(o.value)}</td>
                <td className="py-4">
                  <span className="flex items-center gap-2.5 text-ink-muted">
                    <span className="grid size-8 place-items-center rounded-full bg-brand-tint text-xs font-semibold text-navy">
                      {initials(o.owner)}
                    </span>
                    {shortName(o.owner)}
                  </span>
                </td>
                <td className="py-4 pr-6 text-ink-muted sm:pr-8">{formatDate(o.closeDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-auto flex items-center justify-between border-t border-line px-6 py-4 text-sm text-ink-muted sm:px-8">
        <p>
          Showing {recentOpportunities.length} of {opportunityTotals.total} opportunities
        </p>
        <div className="flex items-center gap-3">
          <button disabled className="grid size-7 place-items-center rounded disabled:opacity-40" aria-label="Previous page">
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-ink">1 of {opportunityTotals.pages}</span>
          <button className="grid size-7 place-items-center rounded hover:bg-surface" aria-label="Next page">
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </Card>
  );
}
