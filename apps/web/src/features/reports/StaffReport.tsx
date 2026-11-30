import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Badge, ErrorNotice, Spinner, Table } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { downloadCsv, Empty, fmtMoney, count, fmtNumber, num, R, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState } from "./shared";

export default function StaffReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.staff.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;
  const currency = d?.meta.currency ?? "ZMW";
  const c = d?.columns;

  // Columns appear only when the viewer may see the underlying data.
  const columns = c
    ? [
        ...(c.leads ? [["Leads captured", "leadsCaptured"], ["Leads converted", "leadsConverted"]] : []),
        ...(c.work ? [["Activities", "activities"], ["Calls", "calls"], ["Visits & meetings", "visits"], ["Tasks done", "tasksCompleted"], ["Overdue now", "tasksOverdue"]] : []),
        ...(c.sales ? [["Deals won", "wonCount"]] : []),
      ] as [string, "leadsCaptured" | "leadsConverted" | "activities" | "calls" | "visits" | "tasksCompleted" | "tasksOverdue" | "wonCount"][]
    : [];

  const csv = d
    ? () => {
        const head = ["Name", "Role", "Branch", "Active", ...columns.map(([label]) => label), ...(c?.sales ? [`Won value (${currency})`] : [])];
        const rows = d.rows.map((r) => [r.name, r.role, r.branch, r.active ? "Yes" : "No", ...columns.map(([, k]) => r[k]), ...(c?.sales ? [r.wonValue] : [])]);
        const total = ["Total", null, null, null, ...columns.map(([, k]) => d.totals[k]), ...(c?.sales ? [d.totals.wonValue] : [])];
        downloadCsv("Staff performance", d.meta, filters.periodLabel, brandName, [head, ...rows, total]);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Staff performance" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          <StatGrid>
            <Stat label="Staff in this report" value={fmtNumber(d.totals.staff)} note="Active staff, plus anyone inactive who did work in the period" />
            {c?.leads && <Stat label="Leads captured" value={fmtNumber(d.totals.leadsCaptured)} note={`${fmtNumber(d.totals.leadsConverted)} converted`} />}
            {c?.work && <Stat label="Activities logged" value={fmtNumber(d.totals.activities)} note={`${fmtNumber(d.totals.tasksCompleted)} tasks done · ${fmtNumber(d.totals.tasksOverdue)} overdue now`} />}
            {c?.sales && <Stat label="Won value" value={fmtMoney(d.totals.wonValue, currency)} note={`${count(d.totals.wonCount, "deal", "deals")} won`} />}
          </StatGrid>

          <Section
            title="Performance by person"
            subtitle="Work in the period, by the person who captured, owns or was assigned it. Staff are listed under their home branch; sorted by won value."
          >
            {d.rows.length === 0 ? (
              <Empty>No staff in this branch.</Empty>
            ) : (
              <Table head={["Name", "Branch", ...columns.map(([label]) => R(label)), ...(c?.sales ? [R("Won value")] : [])]} minWidth={1100}>
                {d.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <p className="whitespace-nowrap font-medium text-ink">{r.name}</p>
                      <p className="text-[13px] text-ink-muted">
                        {r.role ?? "No role"}
                        {!r.active && (
                          <Badge tone="neutral" className="ml-2">
                            Inactive
                          </Badge>
                        )}
                      </p>
                    </td>
                    <td className="text-ink-muted">{r.branch ?? "—"}</td>
                    {columns.map(([, k]) => (
                      <td key={k} className={cn(num, k === "tasksOverdue" && (r[k] ?? 0) > 0 && "font-semibold text-danger")}>
                        {fmtNumber(r[k])}
                      </td>
                    ))}
                    {c?.sales && <td className={num}>{fmtMoney(r.wonValue, currency)}</td>}
                  </tr>
                ))}
                <tr className="bg-[#f6f8fb] font-semibold text-ink">
                  <td>Total</td>
                  <td />
                  {columns.map(([, k]) => (
                    <td key={k} className={num}>
                      {fmtNumber(d.totals[k])}
                    </td>
                  ))}
                  {c?.sales && <td className={num}>{fmtMoney(d.totals.wonValue, currency)}</td>}
                </tr>
              </Table>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
