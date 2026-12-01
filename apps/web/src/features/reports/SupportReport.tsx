import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { downloadCsv, Empty, fmtNumber, fmtPct, num, R, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState, type Reports } from "./shared";

type Row = Reports["support"]["byCategory"][number];

/** "3.5 h" under two days, otherwise "4.2 days". */
const duration = (h: number | null) => (h == null ? "—" : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} days`);

function ServiceTable({ rows, label }: { rows: Row[]; label: string }) {
  if (rows.length === 0) return <Empty>No tickets.</Empty>;
  return (
    <Table head={[label, R("Opened"), R("Resolved"), R("Open now"), R("Overdue now"), R("On time"), R("Avg. resolution")]} minWidth={820}>
      {rows.map((r) => (
        <tr key={r.name}>
          <td className="font-medium text-ink">{r.name}</td>
          <td className={num}>{fmtNumber(r.opened)}</td>
          <td className={num}>{fmtNumber(r.resolved)}</td>
          <td className={num}>{fmtNumber(r.openNow)}</td>
          <td className={cn(num, r.overdueNow > 0 && "font-semibold text-danger")}>{fmtNumber(r.overdueNow)}</td>
          <td className={num}>{fmtPct(r.metDeadline)}</td>
          <td className={num}>{duration(r.avgResolutionHours)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default function SupportReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.support.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;

  const csv = d
    ? () => {
        const t = d.totals;
        const head = ["Opened", "Resolved", "Open now", "Overdue now", "Resolved on time (%)", "Avg. first response (hours)", "Avg. resolution (hours)"];
        const line = (r: Row) => [r.name, r.opened, r.resolved, r.openNow, r.overdueNow, r.metDeadline, r.avgFirstResponseHours, r.avgResolutionHours];
        const rows: (string | number | null)[][] = [
          ["Measure", "Value"],
          ["Tickets opened", t.opened],
          ["Complaints opened", t.complaints],
          ["Tickets resolved", t.resolved],
          ["Open now", t.openNow],
          ["Overdue now", t.overdueNow],
          ["Resolved on time (%)", t.metDeadline],
          ["Average first response (hours)", t.avgFirstResponseHours],
          ["Average time to resolve (hours)", t.avgResolutionHours],
        ];
        for (const [title, list] of [["Category", d.byCategory], ["Priority", d.byPriority], ["Branch", d.byBranch], ["Assigned to", d.byPerson]] as const) {
          rows.push([], [title, ...head], ...list.map(line));
        }
        downloadCsv("Customer service", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Customer service" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          <StatGrid>
            <Stat label="Tickets opened" value={fmtNumber(d.totals.opened)} note={`${fmtNumber(d.totals.complaints)} of them complaints`} />
            <Stat label="Resolved on time" value={fmtPct(d.totals.metDeadline)} note={`${fmtNumber(d.totals.resolved)} resolved in the period`} />
            <Stat label="Open now" value={fmtNumber(d.totals.openNow)} note={`${fmtNumber(d.totals.overdueNow)} past their deadline`} />
            <Stat
              label="Average time to resolve"
              value={duration(d.totals.avgResolutionHours)}
              note={`First response in ${duration(d.totals.avgFirstResponseHours)} on average`}
            />
          </StatGrid>
          <p className="text-sm text-ink-muted">
            "Opened" and response times cover tickets logged in the period; "resolved" and on-time cover tickets resolved in it; "open now" is today's queue.
          </p>
          <Section title="By category">
            <ServiceTable rows={d.byCategory} label="Category" />
          </Section>
          <Section title="By priority">
            <ServiceTable rows={d.byPriority} label="Priority" />
          </Section>
          <Section title="By branch">
            <ServiceTable rows={d.byBranch} label="Branch" />
          </Section>
          <Section title="By person" subtitle="The person each ticket is currently assigned to.">
            <ServiceTable rows={d.byPerson} label="Assigned to" />
          </Section>
        </div>
      )}
    </>
  );
}
