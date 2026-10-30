import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, ExternalLink, MapPin, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button, Panel } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { formatDue } from "@/features/tasks/shared";
import { AddressModal } from "./ContactsAddresses";
import { addressText, type CustomerData } from "./common";
import { missingProfileItems } from "./figures";

function SideCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Panel>
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {action}
      </div>
      <div className="px-5 py-4">{children}</div>
    </Panel>
  );
}

/** Label/value row in the sidebar's definition lists. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children ?? <span className="text-ink-muted">—</span>}</dd>
    </div>
  );
}

/** The next open task for this customer, linking to the Tasks & interactions tab. */
function NextTaskRow({ customerId }: { customerId: string }) {
  const trpc = useTRPC();
  const can = useCan();
  const next = useQuery({
    ...trpc.tasks.list.queryOptions({ view: "team", status: "open", customerId, page: 1, pageSize: 1 }),
    enabled: can("tasks.read"),
  });
  if (!can("tasks.read")) return null;
  const task = next.data?.items[0];
  return (
    <Row label="Next task">
      {next.isPending ? (
        <span className="text-ink-muted">…</span>
      ) : task ? (
        <Link to={`/customers/${customerId}/interactions`} className="hover:underline">
          <span className="text-link">{task.title}</span>
          <span className={cn("block text-xs", task.overdue ? "font-medium text-danger" : "text-ink-muted")}>
            {task.overdue ? "Overdue · " : ""}
            {formatDue(task.dueAt)}
          </span>
        </Link>
      ) : (
        <span className="text-ink-muted">None scheduled</span>
      )}
    </Row>
  );
}

function AboutCard({ c }: { c: CustomerData }) {
  const lead = c.convertedFromLeads[0];
  const legalName = c.customerType === "BUSINESS" ? c.businessName : [c.firstName, c.middleName, c.lastName].filter(Boolean).join(" ");
  return (
    <SideCard title="About">
      <dl className="-my-2 divide-y divide-line">
        <Row label={c.customerType === "BUSINESS" ? "Business name" : "Legal name"}>{legalName || c.name}</Row>
        {c.customerType === "INDIVIDUAL" && <Row label="Date of birth">{c.dateOfBirth ? formatDate(c.dateOfBirth) : null}</Row>}
        <Row label="Email">
          {c.primaryEmail ? (
            <a href={`mailto:${c.primaryEmail}`} className="text-link hover:underline">
              {c.primaryEmail}
            </a>
          ) : null}
        </Row>
        <Row label="Branch">{c.branch.name}</Row>
        <Row label="Owner">{c.owner?.name ?? <span className="text-ink-muted">Unassigned</span>}</Row>
        <Row label="Source">
          {lead ? (
            <Link to={`/leads/${lead.id}`} className="text-link hover:underline">
              Lead {lead.reference}
            </Link>
          ) : (
            "Added directly"
          )}
        </Row>
        <NextTaskRow customerId={c.id} />
        <Row label="Last contact">{c.lastInteractionAt ? formatDateTime(c.lastInteractionAt) : <span className="text-ink-muted">None recorded</span>}</Row>
        <Row label="Created">
          {formatDate(c.createdAt)}
          {c.createdBy && <span className="text-ink-muted"> by {c.createdBy.name}</span>}
        </Row>
      </dl>
      {c.notes && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-sm text-ink">{c.notes}</p>}
    </SideCard>
  );
}

function CompletenessCard({ c }: { c: CustomerData }) {
  const missing = missingProfileItems(c);
  const pct = c.profileCompleteness;
  return (
    <SideCard title="Profile completeness" action={<span className="text-sm font-semibold text-ink">{pct}%</span>}>
      <div className="h-2 overflow-hidden rounded-full bg-chart-track">
        <div className={cn("h-full rounded-full", pct >= 80 ? "bg-positive" : pct >= 50 ? "bg-amber-500" : "bg-danger")} style={{ width: `${pct}%` }} />
      </div>
      {missing.length === 0 ? (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-positive">
          <CircleCheck className="size-4" aria-hidden /> Profile complete
        </p>
      ) : (
        <ul className="mt-3 space-y-1 text-sm text-ink-muted">
          {missing.map((m) => (
            <li key={m} className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-line" aria-hidden /> {m}
            </li>
          ))}
        </ul>
      )}
    </SideCard>
  );
}

function LocationCard({ c, canManage }: { c: CustomerData; canManage: boolean }) {
  const [adding, setAdding] = useState(false);
  const address = c.addresses.find((a) => a.isPrimary) ?? c.addresses[0];
  return (
    <SideCard
      title="Location"
      action={
        <Link to={`/customers/${c.id}/contacts`} className="text-xs font-medium text-link hover:underline">
          {c.addresses.length > 1 ? `All ${c.addresses.length}` : "Manage"}
        </Link>
      }
    >
      {address ? (
        <div className="flex gap-3">
          <MapPin className="mt-0.5 size-4 shrink-0 text-brand-red" aria-hidden />
          <div className="min-w-0 text-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{address.addressType}</p>
            <p className="mt-0.5 text-ink">{address.line1}</p>
            {address.line2 && <p className="text-ink">{address.line2}</p>}
            <p className="text-ink-muted">{[address.city, address.province, address.countryCode].filter(Boolean).join(", ")}</p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText(address))}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-link hover:underline"
            >
              View on map <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
        </div>
      ) : (
        <div className="text-sm text-ink-muted">
          No address on file.
          {canManage && (
            <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add address
            </Button>
          )}
        </div>
      )}
      {adding && <AddressModal customerId={c.id} address={null} onClose={() => setAdding(false)} />}
    </SideCard>
  );
}

export default function CustomerSidebar({ customer, canManage }: { customer: CustomerData; canManage: boolean }) {
  return (
    <aside className="space-y-6">
      <AboutCard c={customer} />
      <CompletenessCard c={customer} />
      <LocationCard c={customer} canManage={canManage} />
    </aside>
  );
}
