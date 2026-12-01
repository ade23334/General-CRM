import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import {
  Bar, downloadCsv, Empty, R, fmtChange, fmtMoney, count, fmtNumber, fmtPct, num, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState,
} from "./shared";

export default function SummaryReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.summary.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;

  const csv = d
    ? () => {
        const c = d.meta.currency;
        const rows: (string | number | null)[][] = [["Measure", "Value", "Note"]];
        if (d.leads) rows.push(["Leads captured", d.leads.captured, fmtChange(d.leads.capturedChange)], ["Conversion rate (%)", d.leads.conversionRate, "of leads captured in the period"], ["Leads converted in period", d.leads.convertedInPeriod, null]);
        if (d.sales) rows.push([`Won value (${c})`, d.sales.wonValue, fmtChange(d.sales.wonValueChange)], ["Deals won", d.sales.wonCount, null], [`Open pipeline (${c})`, d.sales.openValue, "today"], ["Open opportunities", d.sales.openCount, "today"]);
        if (d.work) rows.push(["Activities logged", d.work.activities, null], ["Tasks completed", d.work.tasksCompleted, null], ["Tasks overdue", d.work.tasksOverdue, "today"]);
        if (d.messages) rows.push(["Messages sent", d.messages.sent, null], ["Delivery rate (%)", d.messages.deliveryRate, null]);
        if (d.customers) rows.push(["New customers", d.customers.newCustomers, null]);
        if (d.support) rows.push(["Support tickets opened", d.support.opened, null], ["Open tickets", d.support.openNow, "today"], ["Overdue tickets", d.support.overdueNow, "today"]);
        if (d.portfolio) {
          const asOf = d.portfolio.lastSyncedAt ? `from the loan system, last received ${formatDateTime(d.portfolio.lastSyncedAt)}${d.portfolio.stale ? " (may be out of date)" : ""}` : "no loan data received";
          rows.push([`Loan book outstanding (${c})`, d.portfolio.outstanding, asOf], [`Overdue (${c})`, d.portfolio.overdue, asOf], ["Portfolio at risk (%)", d.portfolio.portfolioAtRisk, asOf]);
        }
        if (d.branches?.length) {
          rows.push([], ["Branch", "Leads captured", "Leads converted", "Conversion rate (%)", "Deals won", `Won value (${c})`, `Open pipeline (${c})`]);
          for (const b of d.branches) rows.push([b.name, b.leadsCaptured, b.leadsConverted, b.conversionRate, b.wonCount, b.wonValue, b.openValue]);
        }
        downloadCsv("Summary", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Summary" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "opacity-60 transition-opacity" : undefined}>
          {(d.leads || d.sales) && (
            <StatGrid>
              {d.leads && <Stat label="Leads captured" value={fmtNumber(d.leads.captured)} note={fmtChange(d.leads.capturedChange)} />}
              {d.leads && <Stat label="Conversion rate" value={fmtPct(d.leads.conversionRate)} note={`${fmtNumber(d.leads.convertedInPeriod)} converted in this period`} />}
              {d.sales && <Stat label="Won value" value={fmtMoney(d.sales.wonValue, d.meta.currency)} note={`${count(d.sales.wonCount, "deal", "deals")} · ${fmtChange(d.sales.wonValueChange)}`} />}
              {d.sales && <Stat label="Open pipeline today" value={fmtMoney(d.sales.openValue, d.meta.currency)} note={`${count(d.sales.openCount, "open opportunity", "open opportunities")}`} />}
            </StatGrid>
          )}
          {(d.work || d.messages || d.customers) && (
            <StatGrid>
              {d.work && <Stat label="Activities logged" value={fmtNumber(d.work.activities)} note="Calls, meetings, visits and notes" />}
              {d.work && <Stat label="Tasks completed" value={fmtNumber(d.work.tasksCompleted)} note={`${fmtNumber(d.work.tasksOverdue)} overdue today`} />}
              {d.messages && <Stat label="Messages sent" value={fmtNumber(d.messages.sent)} note={`Delivery rate ${fmtPct(d.messages.deliveryRate)}`} />}
              {d.customers && <Stat label="New customers" value={fmtNumber(d.customers.newCustomers)} note="Customer profiles created" />}
            </StatGrid>
          )}
          {d.support && (
            <StatGrid>
              <Stat label="Support tickets opened" value={fmtNumber(d.support.opened)} note="Customer queries, requests and complaints" />
              <Stat label="Open tickets today" value={fmtNumber(d.support.openNow)} note={`${fmtNumber(d.support.overdueNow)} past their deadline`} />
            </StatGrid>
          )}
          {d.portfolio && d.portfolio.loans > 0 && (
            <>
              <StatGrid>
                <Stat label="Loan book outstanding" value={fmtMoney(d.portfolio.outstanding, d.meta.currency)} note={`${count(d.portfolio.loans, "loan", "loans")}, from the loan system`} />
                <Stat label="Overdue" value={fmtMoney(d.portfolio.overdue, d.meta.currency)} note="Amount past due today" />
                <Stat label="Portfolio at risk" value={fmtPct(d.portfolio.portfolioAtRisk)} note="Outstanding on loans in arrears ÷ outstanding" />
                <Stat
                  label="Loan data last received"
                  value={d.portfolio.lastSyncedAt ? formatDate(d.portfolio.lastSyncedAt) : "—"}
                  note={d.portfolio.stale ? "May be out of date: no update in over 24 hours" : "Up to date"}
                />
              </StatGrid>
            </>
          )}
          {d.branches && (
            <Section title="Branch comparison" subtitle="Leads captured and deals won in the period; open pipeline as of today.">
              {d.branches.length === 0 ? (
                <Empty>No leads or deals in this period.</Empty>
              ) : (
                <Table head={["Branch", R("Leads"), R("Converted"), R("Conversion"), R("Deals won"), R("Won value"), "", R("Open pipeline")]} minWidth={860}>
                  {(() => {
                    const max = Math.max(...d.branches.map((b) => Number(b.wonValue ?? 0)));
                    return d.branches.map((b) => (
                      <tr key={b.id}>
                        <td className="font-medium text-ink">{b.name}</td>
                        <td className={num}>{fmtNumber(b.leadsCaptured)}</td>
                        <td className={num}>{fmtNumber(b.leadsConverted)}</td>
                        <td className={num}>{fmtPct(b.conversionRate)}</td>
                        <td className={num}>{fmtNumber(b.wonCount)}</td>
                        <td className={num}>{fmtMoney(b.wonValue, d.meta.currency)}</td>
                        <td className="w-40">{b.wonValue != null && <Bar value={Number(b.wonValue)} max={max} title={`${b.name}: ${fmtMoney(b.wonValue, d.meta.currency)} won`} />}</td>
                        <td className={num}>{fmtMoney(b.openValue, d.meta.currency)}</td>
                      </tr>
                    ));
                  })()}
                </Table>
              )}
            </Section>
          )}
          {!d.leads && !d.sales && !d.work && !d.messages && !d.customers && <Empty>Your role doesn't include any of the data this summary covers.</Empty>}
        </div>
      )}
    </>
  );
}
