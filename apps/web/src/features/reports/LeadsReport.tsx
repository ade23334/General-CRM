import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import {
  Bar, downloadCsv, Empty, R, fmtChange, fmtNumber, fmtPct, num, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState, type Reports,
} from "./shared";

type Breakdown = Reports["leads"]["bySource"];

function BreakdownTable({ rows, label }: { rows: Breakdown; label: string }) {
  if (rows.length === 0) return <Empty>No leads captured in this period.</Empty>;
  const max = Math.max(...rows.map((r) => r.leads));
  return (
    <Table head={[label, R("Leads"), "", R("Converted"), R("Lost / disqualified"), R("Still open"), R("Conversion")]} minWidth={760}>
      {rows.map((r) => (
        <tr key={r.id ?? "none"}>
          <td className="font-medium text-ink">{r.name}</td>
          <td className={num}>{fmtNumber(r.leads)}</td>
          <td className="w-40">
            <Bar value={r.leads} max={max} title={`${r.name}: ${r.leads} leads`} />
          </td>
          <td className={num}>{fmtNumber(r.converted)}</td>
          <td className={num}>{fmtNumber(r.closed)}</td>
          <td className={num}>{fmtNumber(r.open)}</td>
          <td className={num}>{fmtPct(r.conversionRate)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default function LeadsReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.leads.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;

  const csv = d
    ? () => {
        const t = d.totals;
        const rows: (string | number | null)[][] = [
          ["Measure", "Value"],
          ["Leads captured", t.captured],
          ["Change vs previous period (%)", t.capturedChange],
          ["Converted (of those captured)", t.converted],
          ["Conversion rate (%)", t.conversionRate],
          ["Lost", t.lost],
          ["Disqualified", t.disqualified],
          ["Still open", t.open],
          ["Converted during the period (any capture date)", t.convertedInPeriod],
          [],
          ["Journey step", "Leads that reached it", "Share of captured (%)"],
          ...d.funnel.map((f) => [f.label, f.count, f.share]),
        ];
        for (const [title, list] of [["Source", d.bySource], ["Branch", d.byBranch], ["Service", d.byService]] as const) {
          rows.push([], [title, "Leads", "Converted", "Lost or disqualified", "Still open", "Conversion rate (%)"], ...list.map((r) => [r.name, r.leads, r.converted, r.closed, r.open, r.conversionRate]));
        }
        rows.push([], ["Outcome", "Reason", "Leads"], ...d.reasons.map((r) => [r.outcome, r.reason, r.count]));
        downloadCsv("Leads and conversion", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Leads & conversion" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          <StatGrid>
            <Stat label="Leads captured" value={fmtNumber(d.totals.captured)} note={fmtChange(d.totals.capturedChange)} />
            <Stat label="Converted to customers" value={fmtNumber(d.totals.converted)} note={`${fmtPct(d.totals.conversionRate)} of leads captured`} />
            <Stat label="Lost or disqualified" value={fmtNumber(d.totals.lost + d.totals.disqualified)} note={`${fmtNumber(d.totals.lost)} lost · ${fmtNumber(d.totals.disqualified)} disqualified`} />
            <Stat label="Still in progress" value={fmtNumber(d.totals.open)} note={`${fmtNumber(d.totals.convertedInPeriod)} converted in this period overall`} />
          </StatGrid>

          <Section title="Lead journey" subtitle="How far the leads captured in this period have got through the five steps.">
            {d.totals.captured === 0 ? (
              <Empty>No leads captured in this period.</Empty>
            ) : (
              <Table head={["Step", R("Leads"), R("Share of captured"), ""]} minWidth={600}>
                {d.funnel.map((f) => (
                  <tr key={f.key}>
                    <td className="font-medium text-ink">{f.label}</td>
                    <td className={num}>{fmtNumber(f.count)}</td>
                    <td className={num}>{fmtPct(f.share)}</td>
                    <td className="w-1/2">
                      <Bar value={f.count} max={d.totals.captured} title={`${f.label}: ${f.count} of ${d.totals.captured} leads (${fmtPct(f.share)})`} />
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>

          <Section title="By source" subtitle="Where the leads came from.">
            <BreakdownTable rows={d.bySource} label="Source" />
          </Section>
          <Section title="By branch">
            <BreakdownTable rows={d.byBranch} label="Branch" />
          </Section>
          <Section title="By service" subtitle="The loan or product each lead asked about.">
            <BreakdownTable rows={d.byService} label="Service" />
          </Section>

          <Section title="Why leads were lost or disqualified" subtitle="Reasons recorded for leads captured in this period.">
            {d.reasons.length === 0 ? (
              <Empty>No lost or disqualified leads in this period.</Empty>
            ) : (
              <Table head={["Reason", "Outcome", R("Leads")]} minWidth={520}>
                {d.reasons.map((r, i) => (
                  <tr key={i}>
                    <td className="text-ink">{r.reason}</td>
                    <td>{r.outcome}</td>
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
