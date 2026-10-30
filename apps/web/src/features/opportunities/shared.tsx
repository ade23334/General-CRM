import { Badge, type BadgeTone } from "@/components/ui";
import { formatMoney } from "@/lib/format";

export type OpportunityStatus = "OPEN" | "WON" | "LOST" | "ON_HOLD";

const statusTone: Record<OpportunityStatus, BadgeTone> = { OPEN: "blue", WON: "green", LOST: "red", ON_HOLD: "amber" };
const statusLabel: Record<OpportunityStatus, string> = { OPEN: "Open", WON: "Won", LOST: "Lost", ON_HOLD: "On hold" };

export function StatusBadge({ status }: { status: OpportunityStatus }) {
  return <Badge tone={statusTone[status]}>{statusLabel[status]}</Badge>;
}

export const STATUS_OPTIONS = (Object.keys(statusLabel) as OpportunityStatus[]).map((s) => ({ value: s, label: statusLabel[s] }));

// Pipeline shades from light (early) to dark (late), matching the dashboard.
const stageShades = ["bg-chart-5", "bg-chart-4", "bg-chart-3", "bg-chart-2", "bg-chart-1"];
export function stageShade(index: number, count: number) {
  if (count <= 1) return stageShades[4]!;
  return stageShades[Math.round((index / (count - 1)) * (stageShades.length - 1))]!;
}

/** "K 12,000" for the first currency, "+1 currency" when values span several. */
export function formatTotals(totals: { currency: string; value: string }[]) {
  if (totals.length === 0) return formatMoney(0);
  const [first, ...rest] = totals;
  return `${formatMoney(first!.value, first!.currency)}${rest.length ? ` +${rest.length} currenc${rest.length === 1 ? "y" : "ies"}` : ""}`;
}

/** Readable message from a tRPC error, preferring the first field validation error. */
export function errorText(error: { message: string; data?: { zodError?: { fieldErrors?: Record<string, string[] | undefined>; formErrors?: string[] } | null } | null } | null) {
  if (!error) return undefined;
  const zod = error.data?.zodError;
  if (zod) {
    const first = Object.values(zod.fieldErrors ?? {}).flat()[0] ?? zod.formErrors?.[0];
    if (first) return first;
  }
  return error.message;
}

export type LinkedRecord = { id: string; name: string } | null;

export function linkedLabel(o: { customer: LinkedRecord; lead: LinkedRecord }) {
  if (o.customer) return { kind: "Customer" as const, ...o.customer, href: `/customers/${o.customer.id}` };
  if (o.lead) return { kind: "Lead" as const, ...o.lead, href: `/leads/${o.lead.id}` };
  return null;
}
