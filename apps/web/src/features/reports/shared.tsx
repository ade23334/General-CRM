import { useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import { Download, Printer } from "lucide-react";
import { Button, Input, Select } from "@/components/ui";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useCan, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { dateRanges } from "../dashboard/types";

export type Reports = inferRouterOutputs<AppRouter>["reports"];
export type ReportMeta = Reports["summary"]["meta"];

// ---- Filters, kept in the address bar so they survive switching tabs and can be bookmarked ----

const DAY = 86_400_000;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseDay = (s: string | null) => {
  const m = s && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function useReportFilters() {
  const [params, setParams] = useSearchParams();
  const presets = useMemo(() => dateRanges(), []);
  const rangeKey = params.get("range") ?? "this-month";
  const branchId = params.get("branch") ?? "";

  // Custom periods are whole days: "to" is the last day shown, sent to the API as the next midnight.
  const customFrom = parseDay(params.get("from"));
  const customTo = parseDay(params.get("to"));
  const preset = presets.find((r) => r.key === rangeKey) ?? presets[0]!;
  const custom = rangeKey === "custom";
  const from = custom && customFrom ? customFrom : preset.from;
  const to = custom && customTo ? new Date(customTo.getTime() + DAY) : preset.to;
  const error = custom && (!customFrom || !customTo) ? "Choose a start and end date." : to <= from ? "The end date must be on or after the start date." : null;

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );

  return {
    presets,
    rangeKey: custom ? "custom" : preset.key,
    branchId,
    customFrom: customFrom ? isoDay(customFrom) : isoDay(preset.from),
    customTo: customTo ? isoDay(customTo) : isoDay(new Date(preset.to.getTime() - DAY)),
    error,
    input: { from, to, branchId: branchId || undefined },
    periodLabel: `${dayFmt.format(from)} – ${dayFmt.format(new Date(to.getTime() - DAY))}`,
    setRange: (key: string) =>
      update(
        key === "custom"
          ? { range: "custom", from: isoDay(preset.from), to: isoDay(new Date(preset.to.getTime() - DAY)) }
          : { range: key === "this-month" ? null : key, from: null, to: null },
      ),
    setCustom: (field: "from" | "to", value: string) => update({ range: "custom", [field]: value || null }),
    setBranch: (id: string) => update({ branch: id || null }),
  };
}

export type ReportFiltersState = ReturnType<typeof useReportFilters>;

export function ReportFilters({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const can = useCan();
  const me = useMe();
  const branches = useQuery(trpc.branches.options.queryOptions());
  const allBranches = can("data.all_branches");
  const branchCount = branches.data?.length ?? 0;

  return (
    <div className="mb-5 flex flex-wrap items-end gap-3 print:hidden">
      <label className="flex flex-col gap-1 text-sm text-ink-muted">
        Period
        <Select value={filters.rangeKey} onChange={(e) => filters.setRange(e.target.value)} className="w-44">
          {filters.presets.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
          <option value="custom">Custom dates…</option>
        </Select>
      </label>
      {filters.rangeKey === "custom" && (
        <>
          <label className="flex flex-col gap-1 text-sm text-ink-muted">
            From
            <Input type="date" value={filters.customFrom} max={filters.customTo} onChange={(e) => filters.setCustom("from", e.target.value)} className="w-40" />
          </label>
          <label className="flex flex-col gap-1 text-sm text-ink-muted">
            To
            <Input type="date" value={filters.customTo} min={filters.customFrom} onChange={(e) => filters.setCustom("to", e.target.value)} className="w-40" />
          </label>
        </>
      )}
      {(allBranches || branchCount > 1) && (
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          Branch
          <Select value={filters.branchId} onChange={(e) => filters.setBranch(e.target.value)} className="w-52">
            <option value="">{allBranches ? "All branches" : "All my branches"}</option>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {!allBranches && branchCount <= 1 && me?.primaryBranchName && <p className="pb-2 text-sm text-ink-muted">Branch: {me.primaryBranchName}</p>}
    </div>
  );
}

// ---- Formatting ----

export const fmtNumber = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-GB"));
/** "1 loan", "3 loans". */
export const count = (n: number, one: string, many: string) => `${fmtNumber(n)} ${n === 1 ? one : many}`;
export const fmtPct = (n: number | null | undefined) => (n == null ? "—" : `${n}%`);
export const fmtChange = (n: number | null | undefined) => (n == null ? "nothing in the previous period to compare" : `${n > 0 ? "+" : ""}${n}% vs previous period`);
export const fmtMoney = (v: string | null | undefined, currency: string) => (v == null ? "—" : formatMoney(v, currency));

// ---- Layout pieces ----

/** A titled block of a report; never split across printed pages. */
export function Section({ title, subtitle, children, actions, className }: { title: string; subtitle?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] break-inside-avoid print:shadow-none", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Headline number with a short explanation underneath. */
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] break-inside-avoid print:shadow-none">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-2 text-3xl font-bold tracking-tight text-ink tabular-nums">{value}</p>
      {note && <p className="mt-2 text-[13px] text-ink-muted">{note}</p>}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4 print:grid-cols-4">{children}</div>;
}

/**
 * One-colour horizontal bar sized against the largest value in its table. The number is always printed
 * beside it, so the bar only adds the shape; `title` gives the exact figure on hover.
 */
export function Bar({ value, max, title }: { value: number; max: number; title: string }) {
  const width = max > 0 ? Math.max((value / max) * 100, value > 0 ? 2 : 0) : 0;
  return (
    <div className="h-2.5 w-full min-w-24 rounded-full bg-[#eef2f7]" title={title} role="img" aria-label={title}>
      <div className="h-full rounded-full bg-[var(--org-brand-accent,#356998)] print:bg-[#356998]" style={{ width: `${width}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 pb-6 pt-1 text-sm text-ink-muted">{children}</p>;
}

/** Right-aligned numeric cell. */
export const num = "text-right tabular-nums";
/** Column heading for a numeric column, right-aligned to sit over its numbers. */
export const R = (label: string) => <span className="block text-right">{label}</span>;

// ---- Download and print ----

type Cell = string | number | null | undefined;

function toCsv(rows: Cell[][]) {
  return rows
    .map((r) => r.map((c) => (c == null ? "" : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(","))
    .join("\r\n");
}

/** Builds the report as CSV (opens in Excel) with a header block describing what it covers. */
export function downloadCsv(report: string, meta: ReportMeta, periodLabel: string, brandName: string, body: Cell[][]) {
  const rows: Cell[][] = [
    [`${brandName} CRM — ${report} report`],
    ["Institution", meta.organizationName],
    ["Period", periodLabel],
    ["Branch", meta.branchName],
    ["Currency", meta.currency],
    ["Generated", formatDateTime(meta.generatedAt)],
    [],
    ...body,
  ];
  // The byte-order mark makes Excel read accented names and the currency symbol correctly.
  const url = URL.createObjectURL(new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug(brandName) || "crm"}-${slug(report)}-report-${isoDay(meta.from)}-to-${isoDay(new Date(new Date(meta.to).getTime() - DAY))}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Download / print buttons on screen; on paper, a header saying what the report is. */
export function ReportToolbar({
  title,
  meta,
  periodLabel,
  onCsv,
}: {
  title: string;
  meta: ReportMeta | undefined;
  periodLabel: string;
  onCsv: (() => void) | undefined;
}) {
  const trpc = useTRPC();
  const branding = useQuery(trpc.auth.branding.queryOptions());
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-ink-muted">
          {periodLabel}
          {meta && ` · ${meta.branchName}`}
          {meta && ` · amounts in ${meta.currency}`}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={!onCsv} onClick={onCsv}>
            <Download className="size-4" aria-hidden /> Download CSV
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={!meta} onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden /> Print / PDF
          </Button>
        </div>
      </div>
      {meta && (
        <div className="mb-6 hidden border-b border-line pb-4 print:block">
          <p className="text-sm text-ink-muted">{branding.data?.brandName ?? meta.organizationName} CRM</p>
          <h1 className="text-2xl font-bold text-ink">{title} report</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {periodLabel} · {meta.branchName} · amounts in {meta.currency} · generated {formatDateTime(meta.generatedAt)}
          </p>
        </div>
      )}
    </>
  );
}

export function useBrandName() {
  const trpc = useTRPC();
  return useQuery(trpc.auth.branding.queryOptions()).data?.brandName ?? "CRM";
}
