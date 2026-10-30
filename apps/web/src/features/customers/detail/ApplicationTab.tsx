import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, ExternalLink, FileText } from "lucide-react";
import type { ServiceDetails } from "@mfcrm/contracts";
import { Badge, DetailList, EmptyState, ErrorNotice, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDateTime, formatMoney, humanize } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import type { LeadData } from "../../leads/JourneySections";
import { serviceSummaryItems } from "../../leads/ServiceFields";
import type { CustomerData } from "./common";

/** The lead this customer was converted from (most recent if several). */
export function convertedLeadId(c: CustomerData) {
  const leads = [...c.convertedFromLeads].sort((a, b) => new Date(b.convertedAt ?? 0).getTime() - new Date(a.convertedAt ?? 0).getTime());
  return leads[0]?.id ?? null;
}

/** Loads the converted lead when the user may read leads. */
export function useConvertedLead(c: CustomerData) {
  const trpc = useTRPC();
  const can = useCan();
  const leadId = convertedLeadId(c);
  const enabled = !!leadId && can("leads.read");
  const query = useQuery({ ...trpc.leads.get.queryOptions({ id: leadId ?? "" }), enabled });
  return { leadId, enabled, query };
}

const details = (lead: LeadData) => (lead.serviceDetails ?? {}) as ServiceDetails;

/** Headline application facts: service, amount, term, purpose, income, then the service's own answers. */
export function applicationItems(lead: LeadData): { label: string; value: ReactNode }[] {
  const currency = lead.currency ?? lead.service?.currency ?? "ZMW";
  const fields = lead.service?.formFields ?? [];
  return [
    { label: "Service", value: lead.service?.name ?? null },
    { label: lead.service?.category === "SAVINGS" ? "Deposit amount" : "Amount requested", value: lead.estimatedAmount ? formatMoney(lead.estimatedAmount, currency) : null },
    { label: "Term", value: lead.requestedTermMonths ? `${lead.requestedTermMonths} months` : null },
    { label: "Loan purpose", value: lead.loanPurpose?.label ?? null },
    { label: "Monthly income", value: lead.monthlyIncome ? formatMoney(lead.monthlyIncome, currency) : null },
    ...serviceSummaryItems(fields, details(lead), "CAPTURE", currency),
    ...serviceSummaryItems(fields, details(lead), "NEEDS_ASSESSMENT", currency),
  ].filter((i) => i.value !== null && i.value !== undefined && i.value !== "");
}

export function ApplicationProfileCard({ customer }: { customer: CustomerData }) {
  const can = useCan();
  const { leadId, enabled, query } = useConvertedLead(customer);

  let body: ReactNode;
  if (!leadId) body = <p className="text-sm text-ink-muted">This customer was added directly, not through the lead journey.</p>;
  else if (!can("leads.read")) body = <p className="text-sm text-ink-muted">You don't have access to the lead this customer came from.</p>;
  else if (query.isPending && enabled) body = <Spinner />;
  else if (query.isError) body = <ErrorNotice error={query.error} />;
  else if (query.data) {
    const items = applicationItems(query.data);
    body = items.length ? (
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((i) => (
          <div key={i.label}>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{i.label}</dt>
            <dd className="mt-1 text-sm font-medium text-ink">{i.value}</dd>
          </div>
        ))}
      </dl>
    ) : (
      <p className="text-sm text-ink-muted">No application details were captured on the lead.</p>
    );
  }

  return (
    <Panel>
      <PanelHeader
        title="Application profile"
        description={leadId ? "Captured during the lead journey" : undefined}
        actions={
          leadId &&
          can("leads.read") && (
            <Link to={`/customers/${customer.id}/application`} className="text-sm font-medium text-link hover:text-navy">
              Full application
            </Link>
          )
        }
      />
      <div className="p-5">{body}</div>
    </Panel>
  );
}

function Tick({ done }: { done: boolean }) {
  return done ? <CheckCircle2 className="size-4 shrink-0 text-positive" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-ink-muted" aria-label="Not done" />;
}

function CheckRow({ label, required, done, doneAt, doneBy }: { label: string; required: boolean; done: boolean; doneAt: string | Date | null; doneBy: string | null }) {
  return (
    <li className="flex items-start gap-3 py-2 text-sm">
      <Tick done={done} />
      <div className="min-w-0 flex-1">
        <p className="text-ink">
          {label} {required && <Badge tone="amber" className="ml-1">Required</Badge>}
        </p>
        {done && (
          <p className="text-xs text-ink-muted">
            {doneBy ?? "Unknown user"}
            {doneAt ? ` · ${formatDateTime(doneAt)}` : ""}
          </p>
        )}
      </div>
    </li>
  );
}

export default function ApplicationTab({ customer }: { customer: CustomerData }) {
  const can = useCan();
  const { leadId, query } = useConvertedLead(customer);

  if (!leadId) {
    return (
      <Panel>
        <EmptyState icon={<FileText className="size-8" />} title="No application on file" description="This customer was added directly, not through the lead journey." />
      </Panel>
    );
  }
  if (!can("leads.read")) {
    return (
      <Panel>
        <EmptyState title="No access" description="You need permission to view leads to see this customer's application." />
      </Panel>
    );
  }
  if (query.isPending) return <Spinner />;
  if (query.isError) return <ErrorNotice error={query.error} />;

  const lead = query.data;
  const currency = lead.currency ?? lead.service?.currency ?? "ZMW";
  const fields = lead.service?.formFields ?? [];
  const phase = (p: string) => lead.journey.find((j) => j.phase === p);

  const sections: { key: string; title: string; items: { label: string; value: ReactNode }[]; extra?: ReactNode }[] = [
    {
      key: "CAPTURE",
      title: "Capture",
      items: [
        { label: "Source", value: lead.source?.name ?? null },
        { label: "Service", value: lead.service?.name ?? null },
        { label: "Customer type", value: humanize(lead.customerType) },
        { label: "Temperature", value: humanize(lead.temperature) },
        { label: "Phone", value: lead.phone },
        { label: "Email", value: lead.email },
        ...serviceSummaryItems(fields, details(lead), "CAPTURE", currency),
      ],
    },
    {
      key: "FIRST_CONTACT",
      title: "First contact",
      items: [
        { label: "When", value: lead.firstContactAt ? formatDateTime(lead.firstContactAt) : null },
        { label: "How", value: lead.firstContactChannel ? humanize(lead.firstContactChannel) : null },
        { label: "Outcome", value: lead.firstContactOutcome },
      ],
    },
    {
      key: "NEEDS_ASSESSMENT",
      title: "Needs assessment",
      items: [
        { label: lead.service?.category === "SAVINGS" ? "Deposit amount" : "Amount requested", value: lead.estimatedAmount ? formatMoney(lead.estimatedAmount, currency) : null },
        { label: "Term", value: lead.requestedTermMonths ? `${lead.requestedTermMonths} months` : null },
        { label: "Loan purpose", value: lead.loanPurpose?.label ?? null },
        { label: "Monthly income", value: lead.monthlyIncome ? formatMoney(lead.monthlyIncome, currency) : null },
        { label: "Existing loans elsewhere", value: lead.hasExistingLoans == null ? null : lead.hasExistingLoans ? `Yes${lead.existingLoansNotes ? ` — ${lead.existingLoansNotes}` : ""}` : "No" },
        ...serviceSummaryItems(fields, details(lead), "NEEDS_ASSESSMENT", currency),
      ],
    },
    {
      key: "QUALIFICATION",
      title: "Qualification",
      items: [],
      extra: lead.serviceRequirements.length > 0 && (
        <div className="mb-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Documents and requirements for {lead.service?.name}</p>
          <ul className="divide-y divide-line">
            {lead.serviceRequirements.map((r) => (
              <CheckRow key={r.id} label={r.label} required={r.required} done={r.done} doneAt={r.doneAt} doneBy={r.doneBy} />
            ))}
          </ul>
        </div>
      ),
    },
    { key: "CONVERSION", title: "Conversion", items: [{ label: "Converted", value: lead.convertedAt ? formatDateTime(lead.convertedAt) : null }] },
  ];

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader
          title={`Application · ${lead.reference}`}
          description={`${lead.service?.name ?? "No service"} · owner ${lead.owner?.name ?? "unassigned"} · ${humanize(lead.status)}`}
          actions={
            <Link to={`/leads/${lead.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-link hover:text-navy">
              Open lead <ExternalLink className="size-3.5" aria-hidden />
            </Link>
          }
        />
      </Panel>

      {sections.map((s, i) => {
        const j = phase(s.key);
        const visible = s.items.filter((x) => x.value !== null && x.value !== undefined && x.value !== "");
        return (
          <Panel key={s.key}>
            <PanelHeader title={`${i + 1}. ${s.title}`} actions={j && <Badge tone={j.state === "done" ? "green" : j.state === "current" ? "blue" : "neutral"}>{humanize(j.state)}</Badge>} />
            <div className="p-5">
              {s.extra}
              {visible.length > 0 && <DetailList items={visible} />}
              {j && j.checklist.length > 0 && (
                <div className={visible.length > 0 || s.extra ? "mt-5 border-t border-line pt-4" : ""}>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Checklist</p>
                  <ul className="divide-y divide-line">
                    {j.checklist.map((c) => (
                      <CheckRow key={c.id} label={c.label} required={c.required} done={c.done} doneAt={c.doneAt} doneBy={c.doneBy} />
                    ))}
                  </ul>
                </div>
              )}
              {visible.length === 0 && !s.extra && !(j && j.checklist.length) && <p className="text-sm text-ink-muted">Nothing recorded in this phase.</p>}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
