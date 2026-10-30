// Pieces shared by the Leads and Customers modules.
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Briefcase, Plus } from "lucide-react";
import type { DuplicateMatch } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, Panel, PanelHeader, Spinner, type BadgeTone } from "@/components/ui";
import { formatDate, formatMoney, humanize } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";

/** Field-level messages from a tRPC validation error, keyed by field name. */
export function fieldErrors(error: unknown): Record<string, string> {
  const zod = (error as { data?: { zodError?: { fieldErrors?: Record<string, string[] | undefined> } | null } } | null)?.data?.zodError;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(zod?.fieldErrors ?? {})) if (v?.[0]) out[k] = v[0];
  return out;
}

/** Top-level message, hiding raw validation JSON in favour of the field errors. */
export function formError(error: { message: string; data?: { code?: string } | null } | null | undefined) {
  if (!error) return null;
  if (error.data?.code === "BAD_REQUEST" && error.message.startsWith("[")) return { message: "Check the highlighted fields." };
  return { message: error.message };
}

export const leadStatusTone: Record<string, BadgeTone> = {
  NEW: "blue",
  CONTACTED: "blue",
  INTERESTED: "blue",
  QUALIFICATION: "amber",
  QUALIFIED: "green",
  CONVERTED: "green",
  DISQUALIFIED: "neutral",
  LOST: "red",
};

export const temperatureTone: Record<string, BadgeTone> = { COLD: "blue", WARM: "amber", HOT: "red" };

export const customerStatusTone: Record<string, BadgeTone> = {
  PROSPECT: "blue",
  ACTIVE: "green",
  DORMANT: "amber",
  INACTIVE: "neutral",
  RESTRICTED: "red",
  ARCHIVED: "neutral",
};

/** Shown instead of saving when a lead/customer with the same phone or email already exists. */
export function DuplicateWarning({
  duplicates,
  onContinue,
  onCancel,
  continuing,
}: {
  duplicates: DuplicateMatch[];
  onContinue: () => void;
  onCancel: () => void;
  continuing?: boolean;
}) {
  return (
    <div role="alert" className="rounded-xl border border-[#f6dfb9] bg-[#fdf8ef] p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#8a5a0b]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">This may be a duplicate</p>
          <p className="mt-0.5 text-sm text-ink-muted">These records share the same phone number or email. Open one to check, or continue if this is a different person.</p>
          <ul className="mt-3 divide-y divide-[#f6dfb9] rounded-lg border border-[#f6dfb9] bg-white">
            {duplicates.map((d, i) => (
              <li key={d.id ?? i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">
                  {d.id ? (
                    <Link to={`/${d.kind === "lead" ? "leads" : "customers"}/${d.id}`} target="_blank" className="font-medium text-link hover:underline">
                      {d.name}
                    </Link>
                  ) : (
                    <span className="font-medium text-ink">{d.name}</span>
                  )}
                  {d.reference && <span className="ml-2 text-ink-muted">{d.reference}</span>}
                </span>
                <span className="flex gap-1.5">
                  <Badge>{d.kind === "lead" ? "Lead" : "Customer"}</Badge>
                  <Badge tone="amber">Same {d.matchedOn.join(" & ")}</Badge>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onCancel}>
              Go back and edit
            </Button>
            <Button onClick={onContinue} loading={continuing}>
              Save anyway
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const opportunityTone: Record<string, BadgeTone> = { OPEN: "blue", WON: "green", LOST: "red", ON_HOLD: "amber" };

/** A customer's or lead's opportunities, from the Opportunities module. */
export function OpportunitiesPanel({ customerId, leadId }: { customerId?: string; leadId?: string }) {
  const trpc = useTRPC();
  const can = useCan();
  const enabled = can("opportunities.read");
  const query = useQuery({ ...trpc.opportunities.list.queryOptions({ customerId, leadId, page: 1, pageSize: 10 }), enabled });
  if (!enabled) return null;
  const newHref = `/opportunities/new?${customerId ? `customerId=${customerId}` : `leadId=${leadId}`}`;

  return (
    <Panel>
      <PanelHeader
        title="Opportunities"
        actions={
          can("opportunities.manage") && (
            <Link to={newHref}>
              <Button variant="secondary" size="sm">
                <Plus className="size-4" aria-hidden /> New opportunity
              </Button>
            </Link>
          )
        }
      />
      {query.isPending ? (
        <Spinner />
      ) : query.isError ? (
        <p className="px-5 py-4 text-sm text-danger">Couldn't load opportunities.</p>
      ) : query.data.items.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-6" />} title="No opportunities yet" />
      ) : (
        <ul className="divide-y divide-line">
          {query.data.items.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <Link to={`/opportunities/${o.id}`} className="font-medium text-link hover:underline">
                  {o.name}
                </Link>
                <p className="text-xs text-ink-muted">
                  {o.reference} · {o.stage}
                  {o.expectedCloseAt ? ` · closes ${formatDate(o.expectedCloseAt)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium tabular-nums text-ink">{formatMoney(o.estimatedValue, o.currency ?? "ZMW")}</span>
                <Badge tone={opportunityTone[o.status] ?? "neutral"}>{humanize(o.status)}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
