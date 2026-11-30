import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import {
  Bar, downloadCsv, Empty, fmtChange, fmtNumber, num, R, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState, type Reports,
} from "./shared";

type Trend = NonNullable<Reports["customers"]["activity"]>["trend"];

const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" });
/** Bucket start ("2026-11-03") as a label for its day, week or month. */
function bucketLabel(start: string, unit: string) {
  const [y, m, d] = start.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return unit === "month" ? monthLabel.format(date) : unit === "week" ? `Week of ${dayLabel.format(date)}` : dayLabel.format(date);
}

/**
 * Activities over time as one-colour columns. Every column has an exact hover label, and the same
 * numbers are in the CSV; only a few axis labels are printed so they don't collide.
 */
function TrendChart({ trend }: { trend: Trend }) {
  const peak = Math.max(0, ...trend.points.map((p) => p.count));
  const max = Math.max(1, peak);
  const every = Math.ceil(trend.points.length / 8);
  return (
    <div className="px-5 pb-5">
      <div className="flex h-44 items-end gap-[2px] border-b border-line" role="img" aria-label={`Activities per ${trend.unit}, highest ${peak}`}>
        {trend.points.map((p) => (
          <div key={p.start} className="group relative flex h-full flex-1 items-end" title={`${bucketLabel(p.start, trend.unit)}: ${p.count} activities`}>
            <div
              className="w-full rounded-t-[4px] bg-[var(--org-brand-accent,#356998)] group-hover:opacity-80 print:bg-[#356998]"
              style={{ height: `${(p.count / max) * 100}%`, minHeight: p.count > 0 ? 3 : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-[2px] text-[12px] text-ink-muted">
        {trend.points.map((p, i) => (
          <div key={p.start} className="flex-1 overflow-visible whitespace-nowrap">
            {i % every === 0 ? bucketLabel(p.start, trend.unit).replace("Week of ", "") : ""}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[13px] text-ink-muted">
        Activities per {trend.unit}. Highest: {fmtNumber(peak)}.<span className="print:hidden"> Hover a column for its exact number.</span>
      </p>
    </div>
  );
}

export default function CustomersReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.customers.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;
  const c = d?.customers;
  const a = d?.activity;

  const csv = d
    ? () => {
        const rows: (string | number | null)[][] = [];
        if (c) {
          rows.push(
            ["Measure", "Value"],
            ["New customers", c.totals.newCustomers],
            ["Change vs previous period (%)", c.totals.newCustomersChange],
            ["Individuals", c.totals.individual],
            ["Businesses", c.totals.business],
            ["From converted leads", c.totals.fromLeads],
            ["Added directly", c.totals.addedDirectly],
            ["All customers today", c.totals.allCustomers],
            [],
            ["Branch", "Individuals", "Businesses", "New customers"],
            ...c.byBranch.map((b) => [b.name, b.individual, b.business, b.total]),
            [],
            ["Origin", "New customers"],
            ...c.byOrigin.map((o) => [o.origin, o.count]),
            [],
            ["Customer status today", "Customers"],
            ...c.byStatus.map((s) => [humanize(s.status), s.count]),
            [],
          );
        }
        if (a) {
          rows.push(
            ["Activity type", "Activities", "Minutes recorded"],
            ...a.byType.map((t) => [t.label, t.count, t.minutes]),
            [],
            ["Branch", "Calls", "Visits & meetings", "Other", "Total"],
            ...a.byBranch.map((b) => [b.name, b.calls, b.visits, b.other, b.total]),
            [],
            [`${a.trend.unit[0]!.toUpperCase()}${a.trend.unit.slice(1)} starting`, "Activities"],
            ...a.trend.points.map((p) => [p.start, p.count]),
          );
        }
        downloadCsv("Customers and activity", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Customers & activity" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          {c && (
            <>
              <StatGrid>
                <Stat label="New customers" value={fmtNumber(c.totals.newCustomers)} note={fmtChange(c.totals.newCustomersChange)} />
                <Stat label="Individuals · businesses" value={`${fmtNumber(c.totals.individual)} · ${fmtNumber(c.totals.business)}`} note="Of the new customers" />
                <Stat label="From converted leads" value={fmtNumber(c.totals.fromLeads)} note={`${fmtNumber(c.totals.addedDirectly)} added directly`} />
                <Stat label="All customers today" value={fmtNumber(c.totals.allCustomers)} note="In the branches shown" />
              </StatGrid>
              <div className="grid gap-5 xl:grid-cols-2 print:grid-cols-2">
                <Section title="New customers by branch">
                  {c.byBranch.length === 0 ? (
                    <Empty>No new customers in this period.</Empty>
                  ) : (
                    <Table head={["Branch", R("Individuals"), R("Businesses"), R("Total"), ""]} minWidth={520}>
                      {(() => {
                        const max = Math.max(...c.byBranch.map((b) => b.total));
                        return c.byBranch.map((b) => (
                          <tr key={b.id}>
                            <td className="font-medium text-ink">{b.name}</td>
                            <td className={num}>{fmtNumber(b.individual)}</td>
                            <td className={num}>{fmtNumber(b.business)}</td>
                            <td className={num}>{fmtNumber(b.total)}</td>
                            <td className="w-32">
                              <Bar value={b.total} max={max} title={`${b.name}: ${b.total} new customers`} />
                            </td>
                          </tr>
                        ));
                      })()}
                    </Table>
                  )}
                </Section>
                <div className="space-y-5">
                  <Section title="Where new customers came from">
                    {c.byOrigin.length === 0 ? (
                      <Empty>No new customers in this period.</Empty>
                    ) : (
                      <Table head={["Origin", R("Customers")]} minWidth={360}>
                        {c.byOrigin.map((o) => (
                          <tr key={o.origin}>
                            <td className="text-ink">{o.origin}</td>
                            <td className={num}>{fmtNumber(o.count)}</td>
                          </tr>
                        ))}
                      </Table>
                    )}
                  </Section>
                  <Section title="All customers by status today">
                    <Table head={["Status", R("Customers")]} minWidth={360}>
                      {c.byStatus.map((s) => (
                        <tr key={s.status}>
                          <td className="text-ink">{humanize(s.status)}</td>
                          <td className={num}>{fmtNumber(s.count)}</td>
                        </tr>
                      ))}
                    </Table>
                  </Section>
                </div>
              </div>
            </>
          )}

          {a && (
            <>
              <StatGrid>
                <Stat label="Activities logged" value={fmtNumber(a.totals.activities)} note="Calls, emails, meetings, visits and notes" />
                <Stat label="Calls" value={fmtNumber(a.totals.calls)} />
                <Stat label="Visits & meetings" value={fmtNumber(a.totals.visits)} note="Meetings, field visits and branch visits" />
                <Stat label="Time recorded" value={`${fmtNumber(a.totals.hours)} h`} note="Where a duration was entered" />
              </StatGrid>
              <Section title="Activity over time">
                <TrendChart trend={a.trend} />
              </Section>
              <div className="grid gap-5 xl:grid-cols-2 print:grid-cols-2">
                <Section title="By type">
                  {a.byType.length === 0 ? (
                    <Empty>No activities logged in this period.</Empty>
                  ) : (
                    <Table head={["Type", R("Activities"), R("Minutes")]} minWidth={360}>
                      {a.byType.map((t) => (
                        <tr key={t.type}>
                          <td className="font-medium text-ink">{t.label}</td>
                          <td className={num}>{fmtNumber(t.count)}</td>
                          <td className={num}>{fmtNumber(t.minutes)}</td>
                        </tr>
                      ))}
                    </Table>
                  )}
                </Section>
                <Section title="By branch">
                  {a.byBranch.length === 0 ? (
                    <Empty>No activities logged in this period.</Empty>
                  ) : (
                    <Table head={["Branch", R("Calls"), R("Visits"), R("Other"), R("Total")]} minWidth={420}>
                      {a.byBranch.map((b) => (
                        <tr key={b.id ?? "none"}>
                          <td className="font-medium text-ink">{b.name}</td>
                          <td className={num}>{fmtNumber(b.calls)}</td>
                          <td className={num}>{fmtNumber(b.visits)}</td>
                          <td className={num}>{fmtNumber(b.other)}</td>
                          <td className={num}>{fmtNumber(b.total)}</td>
                        </tr>
                      ))}
                    </Table>
                  )}
                </Section>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
