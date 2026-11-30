import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import {
  Bar, downloadCsv, Empty, R, fmtChange, fmtMoney, count, fmtNumber, fmtPct, num, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState, type Reports,
} from "./shared";

type SalesRows = Reports["pipeline"]["byBranch"];

function SalesTable({ rows, label, currency }: { rows: SalesRows; label: string; currency: string }) {
  if (rows.length === 0) return <Empty>No won or open opportunities.</Empty>;
  const max = Math.max(...rows.map((r) => Number(r.wonValue)));
  return (
    <Table head={[label, R("Deals won"), R("Won value"), "", R("Open deals"), R("Open value")]} minWidth={760}>
      {rows.map((r) => (
        <tr key={r.id ?? "none"}>
          <td className="font-medium text-ink">{r.name}</td>
          <td className={num}>{fmtNumber(r.wonCount)}</td>
          <td className={num}>{fmtMoney(r.wonValue, currency)}</td>
          <td className="w-40">
            <Bar value={Number(r.wonValue)} max={max} title={`${r.name}: ${fmtMoney(r.wonValue, currency)} won`} />
          </td>
          <td className={num}>{fmtNumber(r.openCount)}</td>
          <td className={num}>{fmtMoney(r.openValue, currency)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default function PipelineReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.pipeline.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;
  const currency = d?.meta.currency ?? "ZMW";

  const csv = d
    ? () => {
        const t = d.totals;
        const rows: (string | number | null)[][] = [
          ["Measure", "Value"],
          ["Deals won in period", t.wonCount],
          [`Won value (${currency})`, t.wonValue],
          ["Won value change vs previous period (%)", t.wonValueChange],
          [`Average won deal (${currency})`, t.averageWonValue],
          ["Open opportunities today", t.openCount],
          [`Open pipeline today (${currency})`, t.openValue],
          ["Opportunities opened in period", t.created],
          ["Win rate of those opened (%)", t.winRate],
          [],
          ["Stage (open today)", "Opportunities", `Value (${currency})`],
          ...d.stages.map((s) => [s.stage, s.count, s.value]),
          [],
          ["Opened in period: status", "Opportunities", `Value (${currency})`],
          ...d.cohort.map((c) => [humanize(c.status), c.count, c.value]),
        ];
        for (const [title, list] of [["Branch", d.byBranch], ["Service", d.byService]] as const) {
          rows.push([], [title, "Deals won", `Won value (${currency})`, "Open deals", `Open value (${currency})`], ...list.map((r) => [r.name, r.wonCount, r.wonValue, r.openCount, r.openValue]));
        }
        rows.push([], ["Loss reason", "Opportunities"], ...d.lossReasons.map((r) => [r.reason, r.count]));
        downloadCsv("Sales pipeline", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Sales pipeline" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          <StatGrid>
            <Stat label="Won value" value={fmtMoney(d.totals.wonValue, currency)} note={`${count(d.totals.wonCount, "deal", "deals")} · ${fmtChange(d.totals.wonValueChange)}`} />
            <Stat label="Average won deal" value={fmtMoney(d.totals.averageWonValue, currency)} note="Won value ÷ deals won" />
            <Stat label="Open pipeline today" value={fmtMoney(d.totals.openValue, currency)} note={`${count(d.totals.openCount, "open opportunity", "open opportunities")}`} />
            <Stat label="Win rate" value={fmtPct(d.totals.winRate)} note={`Of ${fmtNumber(d.totals.created)} opened in the period, won ÷ (won + lost)`} />
          </StatGrid>
          {d.totals.otherCurrency > 0 && (
            <p className="text-sm text-ink-muted">
              {fmtNumber(d.totals.otherCurrency)} opportunities in another currency are counted but left out of the {currency} totals.
            </p>
          )}

          <Section title="Open pipeline by stage" subtitle="Opportunities open today, in the stage order set in Settings.">
            {d.totals.openCount === 0 ? (
              <Empty>No open opportunities.</Empty>
            ) : (
              <Table head={["Stage", R("Opportunities"), R("Value"), ""]} minWidth={600}>
                {(() => {
                  const max = Math.max(...d.stages.map((s) => Number(s.value)));
                  return d.stages.map((s) => (
                    <tr key={s.stage}>
                      <td className="font-medium text-ink">{s.stage}</td>
                      <td className={num}>{fmtNumber(s.count)}</td>
                      <td className={num}>{fmtMoney(s.value, currency)}</td>
                      <td className="w-1/3">
                        <Bar value={Number(s.value)} max={max} title={`${s.stage}: ${fmtMoney(s.value, currency)} in ${s.count} opportunities`} />
                      </td>
                    </tr>
                  ));
                })()}
              </Table>
            )}
          </Section>

          <Section title="Opportunities opened in this period" subtitle="Where they stand now.">
            {d.totals.created === 0 ? (
              <Empty>No opportunities were opened in this period.</Empty>
            ) : (
              <Table head={["Status", R("Opportunities"), R("Value")]} minWidth={480}>
                {d.cohort.map((c) => (
                  <tr key={c.status}>
                    <td className="font-medium text-ink">{humanize(c.status)}</td>
                    <td className={num}>{fmtNumber(c.count)}</td>
                    <td className={num}>{fmtMoney(c.value, currency)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>

          <Section title="By branch" subtitle="Deals won in the period and pipeline open today.">
            <SalesTable rows={d.byBranch} label="Branch" currency={currency} />
          </Section>
          <Section title="By service" subtitle="Deals won in the period and pipeline open today, by loan or product.">
            <SalesTable rows={d.byService} label="Service" currency={currency} />
          </Section>

          <Section title="Why deals were lost" subtitle="Reasons recorded for opportunities opened in this period.">
            {d.lossReasons.length === 0 ? (
              <Empty>No lost opportunities in this period.</Empty>
            ) : (
              <Table head={["Reason", R("Opportunities")]} minWidth={420}>
                {d.lossReasons.map((r, i) => (
                  <tr key={i}>
                    <td className="text-ink">{r.reason}</td>
                    <td className={num}>{fmtNumber(r.count)}</td>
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
