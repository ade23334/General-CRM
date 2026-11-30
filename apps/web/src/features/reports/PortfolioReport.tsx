import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Badge, ErrorNotice, Spinner, Table } from "@/components/ui";
import { formatDate, formatDateTime, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import {
  Bar, downloadCsv, Empty, fmtMoney, count, fmtNumber, fmtPct, num, R, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState, type Reports,
} from "./shared";

type Breakdown = Reports["portfolio"]["byProduct"];

function BreakdownTable({ rows, label, currency }: { rows: Breakdown; label: string; currency: string }) {
  if (rows.length === 0) return <Empty>No loans.</Empty>;
  const max = Math.max(...rows.map((r) => Number(r.outstanding)));
  return (
    <Table head={[label, R("Loans"), R("Outstanding"), "", R("Overdue"), R("In arrears"), R("At risk")]} minWidth={820}>
      {rows.map((r) => (
        <tr key={r.name}>
          <td className="font-medium text-ink">{r.name}</td>
          <td className={num}>{fmtNumber(r.loans)}</td>
          <td className={num}>{fmtMoney(r.outstanding, currency)}</td>
          <td className="w-36">
            <Bar value={Number(r.outstanding)} max={max} title={`${r.name}: ${fmtMoney(r.outstanding, currency)} outstanding`} />
          </td>
          <td className={num}>{fmtMoney(r.overdue, currency)}</td>
          <td className={num}>{fmtNumber(r.inArrears)}</td>
          <td className={num}>{fmtPct(r.portfolioAtRisk)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default function PortfolioReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.portfolio.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;
  const currency = d?.meta.currency ?? "ZMW";
  const asOf = d?.freshness.lastSyncedAt ? `as last received from the loan system on ${formatDateTime(d.freshness.lastSyncedAt)}` : "no loan data received yet";

  const csv = d
    ? () => {
        const t = d.totals;
        const rows: (string | number | null)[][] = [
          ["Source", `Loan summaries from the loan system (LMS), read-only, ${asOf}`],
          ["Loans not refreshed in the last " + d.freshness.staleAfterHours + " hours", d.freshness.staleLoans],
          [],
          ["Measure", "Value"],
          ["Loans", t.loans],
          ["Loans with a balance", t.activeLoans],
          ["Borrowers", t.borrowers],
          [`Amount lent (${currency})`, t.principal],
          [`Outstanding (${currency})`, t.outstanding],
          [`Overdue (${currency})`, t.overdue],
          ["Loans in arrears", t.loansInArrears],
          [`Outstanding on loans in arrears (${currency})`, t.atRiskOutstanding],
          ["Portfolio at risk (%)", t.portfolioAtRisk],
          ["Payments due in the next 7 days", d.dueSoon.next7Days.loans],
          [`Amount due in the next 7 days (${currency})`, d.dueSoon.next7Days.amount],
          ["Payments due in the next 30 days", d.dueSoon.next30Days.loans],
          [`Amount due in the next 30 days (${currency})`, d.dueSoon.next30Days.amount],
          [],
          ["Loan status", "Loans", `Outstanding (${currency})`, `Overdue (${currency})`],
          ...d.byStatus.map((s) => [s.status, s.loans, s.outstanding, s.overdue]),
        ];
        for (const [title, list] of [["Product", d.byProduct], ["Branch", d.byBranch]] as const) {
          rows.push([], [title, "Loans", `Amount lent (${currency})`, `Outstanding (${currency})`, `Overdue (${currency})`, "Loans in arrears", "Portfolio at risk (%)"], ...list.map((r) => [r.name, r.loans, r.principal, r.outstanding, r.overdue, r.inArrears, r.portfolioAtRisk]));
        }
        rows.push(
          [],
          ["Customer", "Customer ref", "Branch", "Loan ID", "Product", "Status", "Currency", "Outstanding", "Overdue", "Next due", "Next due amount", "Last received"],
          ...d.arrears.map((a) => [a.customerName, a.customerReference, a.branch, a.externalLoanId, a.productName, a.loanStatus, a.currency, a.outstanding, a.overdue, formatDate(a.nextDueAt), a.nextDueAmount, formatDateTime(a.syncedAt)]),
        );
        downloadCsv("Loan portfolio", d.meta, "Today (not period-based)", brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Loan portfolio" meta={d?.meta} periodLabel="Today's position" onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          <div className="rounded-xl border border-line bg-[#f6f8fb] px-5 py-3 text-sm text-ink-muted">
            Read-only loan summaries from the loan management system (LMS), {asOf}. The CRM never calculates or changes balances. This is today's
            position, so the period filter doesn't apply; the branch filter does (loans follow the customer's branch).
          </div>
          {d.freshness.staleLoans > 0 && (
            <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-sm text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              <p>
                <b>{fmtNumber(d.freshness.staleLoans)}</b> of {fmtNumber(d.totals.loans)} loans haven't been updated by the loan system in over {d.freshness.staleAfterHours} hours, so
                their figures may be out of date. Check the LMS integration page if updates have stopped.
              </p>
            </div>
          )}

          <StatGrid>
            <Stat label="Outstanding" value={fmtMoney(d.totals.outstanding, currency)} note={`${count(d.totals.activeLoans, "loan", "loans")} with a balance · ${count(d.totals.borrowers, "borrower", "borrowers")}`} />
            <Stat label="Overdue" value={fmtMoney(d.totals.overdue, currency)} note={`${count(d.totals.loansInArrears, "loan", "loans")} in arrears`} />
            <Stat label="Portfolio at risk" value={fmtPct(d.totals.portfolioAtRisk)} note={`${fmtMoney(d.totals.atRiskOutstanding, currency)} outstanding on loans in arrears`} />
            <Stat label="Due in the next 30 days" value={fmtMoney(d.dueSoon.next30Days.amount, currency)} note={`${count(d.dueSoon.next30Days.loans, "payment", "payments")} · ${fmtMoney(d.dueSoon.next7Days.amount, currency)} in the next 7 days`} />
          </StatGrid>
          {d.totals.otherCurrency > 0 && (
            <p className="text-sm text-ink-muted">
              {fmtNumber(d.totals.otherCurrency)} loans in another currency are counted but left out of the {currency} totals.
            </p>
          )}

          <Section title="By loan status" subtitle="Statuses exactly as the loan system reports them.">
            {d.byStatus.length === 0 ? (
              <Empty>No loans.</Empty>
            ) : (
              <Table head={["Status", R("Loans"), R("Outstanding"), R("Overdue")]} minWidth={520}>
                {d.byStatus.map((s) => (
                  <tr key={s.status}>
                    <td className="font-medium text-ink">{humanize(s.status)}</td>
                    <td className={num}>{fmtNumber(s.loans)}</td>
                    <td className={num}>{fmtMoney(s.outstanding, currency)}</td>
                    <td className={num}>{fmtMoney(s.overdue, currency)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>
          <Section title="By product" subtitle="At risk = outstanding on loans with anything overdue ÷ outstanding.">
            <BreakdownTable rows={d.byProduct} label="Product" currency={currency} />
          </Section>
          <Section title="By branch" subtitle="The borrower's branch in the CRM.">
            <BreakdownTable rows={d.byBranch} label="Branch" currency={currency} />
          </Section>

          <Section title="Largest arrears" subtitle="Loans with an overdue amount, largest first (top 25).">
            {d.arrears.length === 0 ? (
              <Empty>No loans in arrears.</Empty>
            ) : (
              <Table head={["Customer", "Loan", "Status", R("Outstanding"), R("Overdue"), "Next due", "Last received"]} minWidth={980}>
                {d.arrears.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/customers/${a.customerId}`} className="font-medium text-link hover:text-navy print:text-ink">
                        {a.customerName}
                      </Link>
                      <p className="text-[13px] text-ink-muted">
                        {a.customerReference} · {a.branch}
                      </p>
                    </td>
                    <td>
                      <p className="text-ink">{a.externalLoanId}</p>
                      <p className="text-[13px] text-ink-muted">{a.productName ?? "Product not given"}</p>
                    </td>
                    <td>{humanize(a.loanStatus)}</td>
                    <td className={num}>{fmtMoney(a.outstanding, a.currency)}</td>
                    <td className={`${num} font-semibold text-danger`}>{fmtMoney(a.overdue, a.currency)}</td>
                    <td className="whitespace-nowrap">
                      {formatDate(a.nextDueAt)}
                      {a.nextDueAmount && <p className="text-[13px] text-ink-muted">{fmtMoney(a.nextDueAmount, a.currency)}</p>}
                    </td>
                    <td className="whitespace-nowrap">
                      {formatDate(a.syncedAt)}
                      {a.stale && (
                        <Badge tone="amber" className="ml-2">
                          May be out of date
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
