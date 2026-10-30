import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { History, Phone, Plus, UserRound } from "lucide-react";
import { Badge, EmptyState, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { actionLabel } from "./ActivityTab";
import { ApplicationProfileCard } from "./ApplicationTab";
import { ContactModal } from "./ContactsAddresses";
import type { ContactRow, CustomerData } from "./common";

const isNextOfKin = (k: ContactRow) => (k.relationship ?? "").toLowerCase().replace(/[^a-z]/g, "") === "nextofkin";

function ReferenceContactsCard({ c, canManage }: { c: CustomerData; canManage: boolean }) {
  const [adding, setAdding] = useState<string | null>(null);
  const nextOfKin = c.contacts.find(isNextOfKin);
  const references = c.contacts.filter((k) => k !== nextOfKin).slice(0, 2); // already ordered primary first
  const slots: { title: string; contact: ContactRow | undefined; relationship: string }[] = [
    { title: "Next of kin", contact: nextOfKin, relationship: "Next of kin" },
    { title: "Reference 1", contact: references[0], relationship: "" },
    { title: "Reference 2", contact: references[1], relationship: "" },
  ];

  return (
    <Panel>
      <PanelHeader
        title="Reference contacts"
        description="Next of kin and people who can vouch for this customer."
        actions={
          <Link to={`/customers/${c.id}/contacts`} className="text-sm font-medium text-link hover:text-navy">
            Manage contacts
          </Link>
        }
      />
      <div className="grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
        {slots.map((s) => (
          <div key={s.title} className="px-5 py-4">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{s.title}</p>
            {s.contact ? (
              <div className="mt-2 flex gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-tint text-navy">
                  <UserRound className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">{s.contact.name}</p>
                  {s.contact.phone ? (
                    <a href={`tel:${s.contact.phone}`} className="inline-flex items-center gap-1 text-sm text-link hover:underline">
                      <Phone className="size-3" aria-hidden /> {s.contact.phone}
                    </a>
                  ) : (
                    <p className="text-sm text-ink-muted">No phone</p>
                  )}
                  {s.contact.relationship && s.title !== "Next of kin" && (
                    <div className="mt-1.5">
                      <Badge>{s.contact.relationship}</Badge>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-2">
                <p className="text-sm text-ink-muted">Not provided</p>
                {canManage && (
                  <button onClick={() => setAdding(s.relationship)} className="mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-link hover:underline">
                    <Plus className="size-3.5" aria-hidden /> Add {s.title === "Next of kin" ? "next of kin" : "reference"}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {adding !== null && <ContactModal customerId={c.id} contact={null} defaultRelationship={adding || undefined} onClose={() => setAdding(null)} />}
    </Panel>
  );
}

function RecentActivityCard({ customerId }: { customerId: string }) {
  const trpc = useTRPC();
  const activity = useQuery(trpc.customers.activity.queryOptions({ id: customerId, page: 1, pageSize: 5 }));
  return (
    <Panel>
      <PanelHeader
        title="Recent history"
        actions={
          <Link to={`/customers/${customerId}/activity`} className="text-sm font-medium text-link hover:text-navy">
            View all
          </Link>
        }
      />
      {activity.isPending ? (
        <Spinner />
      ) : activity.isError || activity.data.items.length === 0 ? (
        <EmptyState icon={<History className="size-7" />} title={activity.isError ? "Couldn't load activity" : "No activity yet"} />
      ) : (
        <ol className="relative px-5 py-4">
          {activity.data.items.map((e, i) => (
            <li key={e.id} className="relative flex gap-4 pb-4 last:pb-0">
              {i < activity.data.items.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-line" aria-hidden />}
              <span className="relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-white bg-chart-3 ring-1 ring-line" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{actionLabel(e.action)}</p>
                <p className="text-xs text-ink-muted">
                  {e.actor?.name ?? "System"} · {formatDateTime(e.occurredAt)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export default function OverviewTab({ customer, canManage }: { customer: CustomerData; canManage: boolean }) {
  return (
    <div className="space-y-6">
      <ApplicationProfileCard customer={customer} />
      <ReferenceContactsCard c={customer} canManage={canManage} />
      <RecentActivityCard customerId={customer.id} />
    </div>
  );
}
