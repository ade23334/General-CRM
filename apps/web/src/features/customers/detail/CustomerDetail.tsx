import { useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, BadgeCheck, Pencil, Phone, Tag } from "lucide-react";
import { Badge, Button, ErrorNotice, Spinner } from "@/components/ui";
import { formatDate, formatMoney, humanize, initials } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import DocumentsPanel from "@/features/documents/DocumentsPanel";
import CustomerLoansPanel from "@/features/lms/CustomerLoansPanel";
import ConversationPanel from "@/features/omnichannel/ConversationPanel";
import ActivityTimeline from "@/features/tasks/activities/ActivityTimeline";
import TasksPanel from "@/features/tasks/TasksPanel";
import { customerStatusTone, OpportunitiesPanel } from "../shared";
import ActivityTab from "./ActivityTab";
import ApplicationTab from "./ApplicationTab";
import { identifierLabel, type CustomerData } from "./common";
import { AddressesPanel, ContactsPanel } from "./ContactsAddresses";
import { useCustomerFigures } from "./figures";
import { IdentifiersPanel, RevealButton, useIdentifierReveal } from "./IdentityPanel";
import { EditProfileModal, StatusModal, TagsModal } from "./modals";
import OverviewTab from "./OverviewTab";
import CustomerSidebar from "./Sidebar";

function BackLink() {
  return (
    <Link to="/customers" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Customers
    </Link>
  );
}

/** One cell of the key-facts strip under the header. */
function Stat({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 bg-white px-5 py-4", className)}>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</dt>
      <dd className="mt-1 truncate text-base font-semibold text-ink">{children}</dd>
      {hint && <dd className="mt-0.5 truncate text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}

function KeyFacts({ c }: { c: CustomerData }) {
  const can = useCan();
  const figures = useCustomerFigures(c);
  const { revealed, toggle } = useIdentifierReveal();
  const primaryId = c.identifiers.find((i) => i.type === "NATIONAL_ID") ?? c.identifiers.find((i) => i.type === "BUSINESS_REGISTRATION") ?? c.identifiers[0];
  const { loans, pipeline } = figures;

  return (
    <dl className="grid grid-cols-2 gap-px border-t border-line bg-line lg:grid-cols-5">
      <Stat label="Phone">
        {c.primaryPhone ? (
          <span className="inline-flex items-center gap-2">
            <a href={`tel:${c.primaryPhone}`} className="inline-flex items-center gap-1.5 text-link hover:underline">
              <Phone className="size-4" aria-hidden /> {c.primaryPhone}
            </a>
            {can("communications.read") && (
              <Link to={`/customers/${c.id}/messages`} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] font-semibold text-link hover:bg-brand-tint" title="Send a message">
                SMS
              </Link>
            )}
          </span>
        ) : (
          <span className="font-normal text-ink-muted">Not provided</span>
        )}
      </Stat>
      <Stat label={primaryId ? identifierLabel[primaryId.type] : "Identity number"} hint={primaryId?.verifiedAt ? "Verified" : primaryId ? "Not verified" : undefined}>
        {primaryId ? (
          <span className="flex items-center gap-1.5">
            <span className="font-mono">{revealed[primaryId.id] ?? primaryId.masked}</span>
            {can("customers.identifiers") && <RevealButton id={primaryId.id} shown={!!revealed[primaryId.id]} onToggle={toggle} />}
          </span>
        ) : (
          <span className="font-normal text-ink-muted">Not on file</span>
        )}
      </Stat>
      <Stat
        label="Loan balance (LMS)"
        hint={
          loans.pending ? undefined : !loans.linked ? (
            "Not linked to the LMS"
          ) : loans.overdue > 0 ? (
            <span className="font-medium text-danger">{formatMoney(loans.overdue, loans.currency)} overdue</span>
          ) : loans.stale ? (
            <span className="inline-flex items-center gap-1 text-amber-700">
              <AlertTriangle className="size-3" aria-hidden /> May be out of date
            </span>
          ) : (
            `${loans.active} active loan${loans.active === 1 ? "" : "s"}`
          )
        }
      >
        {loans.pending ? <span className="font-normal text-ink-muted">…</span> : loans.linked ? formatMoney(loans.outstanding, loans.currency) : <span className="font-normal text-ink-muted">—</span>}
      </Stat>
      <Stat label="Open pipeline" hint={pipeline.allowed ? `${pipeline.count} open opportunit${pipeline.count === 1 ? "y" : "ies"}` : undefined}>
        {!pipeline.allowed ? <span className="font-normal text-ink-muted">—</span> : pipeline.pending ? <span className="font-normal text-ink-muted">…</span> : formatMoney(pipeline.value, pipeline.currency)}
      </Stat>
      <Stat label="Customer since" hint={c.branch.name} className="col-span-2 lg:col-span-1">
        {formatDate(c.relationshipStartedAt)}
      </Stat>
    </dl>
  );
}

interface TabDef {
  to: string;
  label: string;
  count?: number;
  show?: boolean;
}

function TabBar({ tabs, base }: { tabs: TabDef[]; base: string }) {
  return (
    <nav
      className="mt-6 flex gap-6 overflow-x-auto overflow-y-hidden border-b border-line text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      aria-label="Customer sections"
    >
      {tabs
        .filter((t) => t.show !== false)
        .map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.to === base}
            className={({ isActive }) =>
              cn(
                "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 pb-3 pt-1 transition-colors",
                isActive ? "border-navy font-semibold text-navy" : "border-transparent text-ink-muted hover:border-line hover:text-ink",
              )
            }
          >
            {t.label}
            {t.count !== undefined && t.count > 0 && <span className="rounded-full bg-brand-tint px-1.5 py-px text-xs font-medium text-navy">{t.count}</span>}
          </NavLink>
        ))}
    </nav>
  );
}

export default function CustomerDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const can = useCan();
  const customer = useQuery(trpc.customers.get.queryOptions({ id }));
  const [modal, setModal] = useState<null | "edit" | "status" | "tags">(null);

  if (customer.isPending) return <Spinner />;
  if (customer.isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackLink />
        <ErrorNotice error={customer.error} className="mt-4" />
      </div>
    );
  }

  const c = customer.data;
  const canManage = can("customers.manage");
  const verified = c.identifiers.some((i) => i.verifiedAt);
  const base = `/customers/${c.id}`;
  const tabs: TabDef[] = [
    { to: base, label: "Overview" },
    { to: `${base}/loans`, label: "Loans" },
    { to: `${base}/opportunities`, label: "Opportunities", count: c.counts.opportunities, show: can("opportunities.read") },
    { to: `${base}/application`, label: "Application", count: c.convertedFromLeads.length },
    { to: `${base}/contacts`, label: "Contacts & addresses", count: c.contacts.length + c.addresses.length },
    { to: `${base}/identity`, label: "Identity", count: c.identifiers.length },
    { to: `${base}/documents`, label: "Documents", show: can("documents.read") },
    { to: `${base}/interactions`, label: "Tasks & interactions", show: can("tasks.read") },
    { to: `${base}/messages`, label: "Messages", show: can("communications.read") },
    { to: `${base}/activity`, label: "History" },
  ];

  return (
    <div className="mx-auto max-w-[1400px]">
      <BackLink />

      <header className="mt-3 overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-wrap items-start gap-x-5 gap-y-4 p-5 sm:p-6">
          <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-navy font-display text-lg font-bold text-white">{initials(c.name)}</span>
          <div className="min-w-56 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-heading">{c.name}</h1>
              <Badge tone={customerStatusTone[c.status]}>{humanize(c.status)}</Badge>
              {verified && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                  <BadgeCheck className="size-4" aria-hidden /> KYC verified
                </span>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
              <span className="font-mono text-ink">{c.reference}</span>
              <span aria-hidden>·</span>
              <span>{c.customerType === "BUSINESS" ? "Business" : "Individual"}</span>
              <span aria-hidden>·</span>
              <span>{c.branch.name}</span>
              <span aria-hidden>·</span>
              <span>Owner: {c.owner?.name ?? "Unassigned"}</span>
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {c.tags.map((t) => (
                <Badge key={t.id} tone="blue">
                  {t.name}
                </Badge>
              ))}
              {canManage && (
                <button onClick={() => setModal("tags")} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-link hover:bg-surface">
                  <Tag className="size-3" aria-hidden /> {c.tags.length ? "Edit tags" : "Add tags"}
                </button>
              )}
            </div>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setModal("status")}>
                Change status
              </Button>
              <Button onClick={() => setModal("edit")}>
                <Pencil className="size-4" aria-hidden /> Edit profile
              </Button>
            </div>
          )}
        </div>
        <KeyFacts c={c} />
      </header>

      <TabBar tabs={tabs} base={base} />

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <main className="min-w-0">
          <Routes>
            <Route index element={<OverviewTab customer={c} canManage={canManage} />} />
            <Route path="loans" element={<CustomerLoansPanel customerId={c.id} />} />
            <Route path="opportunities" element={can("opportunities.read") ? <OpportunitiesPanel customerId={c.id} /> : <Navigate to={base} replace />} />
            <Route path="application" element={<ApplicationTab customer={c} />} />
            <Route
              path="contacts"
              element={
                <div className="space-y-6">
                  <ContactsPanel customerId={c.id} contacts={c.contacts} canManage={canManage} />
                  <AddressesPanel customerId={c.id} addresses={c.addresses} canManage={canManage} />
                </div>
              }
            />
            <Route path="identity" element={<IdentifiersPanel customerId={c.id} identifiers={c.identifiers} />} />
            <Route
              path="documents"
              element={can("documents.read") ? <DocumentsPanel owner={{ kind: "customer", id: c.id, name: c.name }} /> : <Navigate to={base} replace />}
            />
            <Route
              path="interactions"
              element={
                can("tasks.read") ? (
                  <div className="space-y-6">
                    <TasksPanel customerId={c.id} />
                    <ActivityTimeline customerId={c.id} />
                  </div>
                ) : (
                  <Navigate to={base} replace />
                )
              }
            />
            <Route path="messages" element={can("communications.read") ? <ConversationPanel customerId={c.id} /> : <Navigate to={base} replace />} />
            <Route path="activity" element={<ActivityTab customerId={c.id} />} />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        </main>
        <CustomerSidebar customer={c} canManage={canManage} />
      </div>

      {modal === "edit" && <EditProfileModal customer={c} onClose={() => setModal(null)} />}
      {modal === "status" && <StatusModal customerId={c.id} current={c.status} onClose={() => setModal(null)} />}
      {modal === "tags" && <TagsModal customerId={c.id} current={c.tags.map((t) => t.id)} onClose={() => setModal(null)} />}
    </div>
  );
}
