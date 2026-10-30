import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, EyeOff, MapPin, Pencil, Phone, Plus, ShieldCheck, Tag, Trash2, UserRound } from "lucide-react";
import { CUSTOMER_STATUSES, IDENTIFIER_TYPES, type CustomerStatus, type IdentifierType } from "@mfcrm/contracts";
import {
  Badge,
  Button,
  DetailList,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Modal,
  PageHeader,
  Panel,
  PanelHeader,
  Select,
  Spinner,
} from "@/components/ui";
import { formatDate, formatDateTime, humanize, toDateInput } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import CustomerLoansPanel from "@/features/lms/CustomerLoansPanel";
import { CompletenessBar } from "./CustomerList";
import { CustomerFormFields, type CustomerFormValues } from "./CustomerFormFields";
import { customerStatusTone, fieldErrors, formError, OpportunitiesPanel } from "./shared";
import { LookupTextSelect } from "../leads/lookups";

function useInvalidateCustomers() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(trpc.customers.pathFilter());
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

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        back={<BackLink />}
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{c.reference}</span>
            <Badge tone={customerStatusTone[c.status]}>{humanize(c.status)}</Badge>
            <Badge>{c.customerType === "BUSINESS" ? "Business" : "Individual"}</Badge>
            <span className="text-sm">
              · {c.branch.name} · Owner: {c.owner?.name ?? "Unassigned"}
            </span>
          </span>
        }
        actions={
          canManage && (
            <>
              <Button variant="secondary" onClick={() => setModal("edit")}>
                <Pencil className="size-4" aria-hidden /> Edit profile
              </Button>
              <Button variant="secondary" onClick={() => setModal("status")}>
                Change status
              </Button>
            </>
          )
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        {c.tags.map((t) => (
          <Badge key={t.id} tone="blue">
            {t.name}
          </Badge>
        ))}
        {canManage && (
          <button onClick={() => setModal("tags")} className="inline-flex items-center gap-1 text-sm text-link hover:underline">
            <Tag className="size-3.5" aria-hidden /> {c.tags.length ? "Edit tags" : "Add tags"}
          </button>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Profile" actions={<CompletenessBar value={c.profileCompleteness} />} />
            <div className="p-5">
              <DetailList
                items={[
                  ...(c.customerType === "INDIVIDUAL"
                    ? [
                        { label: "Full name", value: [c.firstName, c.middleName, c.lastName].filter(Boolean).join(" ") },
                        { label: "Date of birth", value: c.dateOfBirth ? formatDate(c.dateOfBirth) : null },
                      ]
                    : [{ label: "Business name", value: c.businessName }]),
                  { label: "Phone", value: c.primaryPhone ? <a href={`tel:${c.primaryPhone}`} className="text-link hover:underline">{c.primaryPhone}</a> : null },
                  { label: "Email", value: c.primaryEmail ? <a href={`mailto:${c.primaryEmail}`} className="text-link hover:underline">{c.primaryEmail}</a> : null },
                  { label: "Customer since", value: formatDate(c.relationshipStartedAt) },
                  { label: "Last interaction", value: c.lastInteractionAt ? formatDateTime(c.lastInteractionAt) : null },
                  {
                    label: "Converted from",
                    value: c.convertedFromLeads.length
                      ? c.convertedFromLeads.map((l) => (
                          <Link key={l.id} to={`/leads/${l.id}`} className="mr-2 text-link hover:underline">
                            {l.reference}
                          </Link>
                        ))
                      : null,
                  },
                  { label: "Created", value: `${formatDateTime(c.createdAt)}${c.createdBy ? ` by ${c.createdBy.name}` : ""}` },
                ]}
              />
              {c.notes && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Notes</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{c.notes}</p>
                </div>
              )}
            </div>
          </Panel>

          <CustomerLoansPanel customerId={c.id} />
          <OpportunitiesPanel customerId={c.id} />
        </div>

        <div className="space-y-6">
          <IdentifiersPanel customerId={c.id} identifiers={c.identifiers} />
          <ContactsPanel customerId={c.id} contacts={c.contacts} canManage={canManage} />
          <AddressesPanel customerId={c.id} addresses={c.addresses} canManage={canManage} />
        </div>
      </div>

      {modal === "edit" && <EditProfileModal customer={c} onClose={() => setModal(null)} />}
      {modal === "status" && <StatusModal customerId={c.id} current={c.status} onClose={() => setModal(null)} />}
      {modal === "tags" && <TagsModal customerId={c.id} current={c.tags.map((t) => t.id)} onClose={() => setModal(null)} />}
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/customers" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Customers
    </Link>
  );
}

type CustomerData = {
  id: string;
  customerType: "INDIVIDUAL" | "BUSINESS";
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  businessName: string | null;
  dateOfBirth: Date | null;
  primaryPhone: string | null;
  primaryEmail: string | null;
  notes: string | null;
  owner: { id: string } | null;
};

function EditProfileModal({ customer, onClose }: { customer: CustomerData; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [values, setValues] = useState<CustomerFormValues>({
    customerType: customer.customerType,
    firstName: customer.firstName ?? "",
    middleName: customer.middleName ?? "",
    lastName: customer.lastName ?? "",
    businessName: customer.businessName ?? "",
    dateOfBirth: toDateInput(customer.dateOfBirth),
    primaryPhone: customer.primaryPhone ?? "",
    primaryEmail: customer.primaryEmail ?? "",
    ownerId: customer.owner?.id ?? "",
    branchId: "",
    notes: customer.notes ?? "",
  });
  const update = useMutation(
    trpc.customers.update.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  const { branchId: _branchId, ...rest } = values;

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit profile"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={update.isPending} onClick={() => update.mutate({ id: customer.id, ...rest, dateOfBirth: values.dateOfBirth || undefined })}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <CustomerFormFields values={values} onChange={(p) => setValues((v) => ({ ...v, ...p }))} errors={fieldErrors(update.error)} mode="edit" />
        <ErrorNotice error={formError(update.error)} />
      </div>
    </Modal>
  );
}

function StatusModal({ customerId, current, onClose }: { customerId: string; current: CustomerStatus; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [status, setStatus] = useState<CustomerStatus>(current);
  const mutation = useMutation(
    trpc.customers.setStatus.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Change status"
      description="Restricted customers stay visible but should not be offered new products."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} disabled={status === current} onClick={() => mutation.mutate({ id: customerId, status })}>
            Update status
          </Button>
        </>
      }
    >
      <Field label="Status" htmlFor="customer-status">
        <Select id="customer-status" value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)}>
          {CUSTOMER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      </Field>
      <ErrorNotice error={formError(mutation.error)} className="mt-4" />
    </Modal>
  );
}

function TagsModal({ customerId, current, onClose }: { customerId: string; current: string[]; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const tags = useQuery(trpc.settings.tagOptions.queryOptions());
  const [selected, setSelected] = useState<Set<string>>(new Set(current));
  const mutation = useMutation(
    trpc.customers.setTags.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal
      open
      onClose={onClose}
      title="Tags"
      description="Tags are managed in Settings."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={() => mutation.mutate({ customerId, tagIds: [...selected] })}>
            Save tags
          </Button>
        </>
      }
    >
      {tags.isPending ? (
        <Spinner />
      ) : !tags.data?.length ? (
        <EmptyState title="No tags defined" description="An administrator can create tags in Settings." />
      ) : (
        <div className="flex flex-wrap gap-2">
          {tags.data.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={selected.has(t.id)}
              onClick={() => toggle(t.id)}
              className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                selected.has(t.id) ? "border-navy bg-brand-tint text-navy" : "border-line bg-white text-ink-muted hover:bg-surface"
              }`}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      <ErrorNotice error={formError(mutation.error)} className="mt-4" />
    </Modal>
  );
}

// ---------- Identifiers ----------

type IdentifierRow = { id: string; type: IdentifierType; masked: string; issuingCountry: string | null; expiresAt: Date | null; verifiedAt: Date | null };

const identifierLabel: Record<IdentifierType, string> = {
  NATIONAL_ID: "NRC",
  PASSPORT: "Passport",
  BUSINESS_REGISTRATION: "Business registration (PACRA)",
  TAX_ID: "TPIN",
  OTHER: "Other",
};

function IdentifiersPanel({ customerId, identifiers }: { customerId: string; identifiers: IdentifierRow[] }) {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateCustomers();
  const canIdentifiers = can("customers.identifiers");
  const [adding, setAdding] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const reveal = useMutation(trpc.customers.identifiers.reveal.mutationOptions());
  const remove = useMutation(trpc.customers.identifiers.remove.mutationOptions({ onSuccess: () => invalidate() }));

  const toggleReveal = (id: string) => {
    if (revealed[id]) {
      setRevealed(({ [id]: _, ...rest }) => rest);
      return;
    }
    reveal.mutate({ id }, { onSuccess: ({ value }) => setRevealed((r) => ({ ...r, [id]: value })) });
  };

  return (
    <Panel>
      <PanelHeader
        title="Identity numbers"
        description={canIdentifiers ? "Revealing a number is recorded in the audit log." : undefined}
        actions={
          canIdentifiers && (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add
            </Button>
          )
        }
      />
      {identifiers.length === 0 ? (
        <EmptyState icon={<ShieldCheck className="size-6" />} title="No identity numbers" />
      ) : (
        <ul className="divide-y divide-line">
          {identifiers.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="text-xs text-ink-muted">{identifierLabel[i.type]}</p>
                <p className="font-mono text-sm text-ink">{revealed[i.id] ?? i.masked}</p>
                {(i.expiresAt || i.verifiedAt) && (
                  <p className="text-xs text-ink-muted">
                    {i.verifiedAt ? `Verified ${formatDate(i.verifiedAt)}` : "Not verified"}
                    {i.expiresAt ? ` · expires ${formatDate(i.expiresAt)}` : ""}
                  </p>
                )}
              </div>
              {canIdentifiers && (
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => toggleReveal(i.id)}
                    className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink"
                    aria-label={revealed[i.id] ? "Hide number" : "Reveal number (logged)"}
                    title={revealed[i.id] ? "Hide" : "Reveal (logged)"}
                  >
                    {revealed[i.id] ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                  <button
                    onClick={() => {
                      if (confirm(`Remove this ${identifierLabel[i.type]}? This is logged.`)) remove.mutate({ id: i.id });
                    }}
                    className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-red-50 hover:text-danger"
                    aria-label="Remove identity number"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {(reveal.error || remove.error) && <ErrorNotice error={formError(reveal.error ?? remove.error)} className="m-5" />}
      {adding && <AddIdentifierModal customerId={customerId} onClose={() => setAdding(false)} />}
    </Panel>
  );
}

function AddIdentifierModal({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [type, setType] = useState<IdentifierType>("NATIONAL_ID");
  const [value, setValue] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const add = useMutation(
    trpc.customers.identifiers.add.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  const errors = fieldErrors(add.error);

  return (
    <Modal
      open
      onClose={onClose}
      title="Add identity number"
      description="Stored encrypted. Only the last four characters are shown afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={add.isPending} disabled={!value.trim()} onClick={() => add.mutate({ customerId, type, value, expiresAt: expiresAt || undefined })}>
            Add
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Type" htmlFor="id-type">
          <Select id="id-type" value={type} onChange={(e) => setType(e.target.value as IdentifierType)}>
            {IDENTIFIER_TYPES.map((t) => (
              <option key={t} value={t}>
                {identifierLabel[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Number" htmlFor="id-value" required error={errors.value} hint={type === "NATIONAL_ID" ? "e.g. 123456/10/1" : undefined}>
          <Input id="id-value" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Expiry date" htmlFor="id-expires" error={errors.expiresAt}>
          <Input id="id-expires" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        </Field>
        <ErrorNotice error={formError(add.error)} />
      </div>
    </Modal>
  );
}

// ---------- Contacts ----------

type ContactRow = { id: string; name: string; relationship: string | null; phone: string | null; email: string | null; isPrimary: boolean };

function ContactsPanel({ customerId, contacts, canManage }: { customerId: string; contacts: ContactRow[]; canManage: boolean }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [editing, setEditing] = useState<ContactRow | "new" | null>(null);
  const remove = useMutation(trpc.customers.contacts.remove.mutationOptions({ onSuccess: () => invalidate() }));

  return (
    <Panel>
      <PanelHeader
        title="Contacts"
        description="Next of kin, guarantors and business contacts."
        actions={
          canManage && (
            <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> Add
            </Button>
          )
        }
      />
      {contacts.length === 0 ? (
        <EmptyState icon={<UserRound className="size-6" />} title="No contacts" />
      ) : (
        <ul className="divide-y divide-line">
          {contacts.map((k) => (
            <li key={k.id} className="flex items-start justify-between gap-3 px-5 py-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-ink">
                  {k.name}
                  {k.isPrimary && <Badge tone="blue" className="ml-2">Primary</Badge>}
                </p>
                {k.relationship && <p className="text-xs text-ink-muted">{k.relationship}</p>}
                <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-muted">
                  {k.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="size-3" aria-hidden /> {k.phone}
                    </span>
                  )}
                  {k.email && <span>{k.email}</span>}
                </p>
              </div>
              {canManage && (
                <RowActions
                  onEdit={() => setEditing(k)}
                  onRemove={() => {
                    if (confirm(`Remove ${k.name} from this customer's contacts?`)) remove.mutate({ id: k.id });
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {remove.error && <ErrorNotice error={formError(remove.error)} className="m-5" />}
      {editing && <ContactModal customerId={customerId} contact={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function ContactModal({ customerId, contact, onClose }: { customerId: string; contact: ContactRow | null; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [values, setValues] = useState({
    name: contact?.name ?? "",
    relationship: contact?.relationship ?? "",
    phone: contact?.phone ?? "",
    email: contact?.email ?? "",
    isPrimary: contact?.isPrimary ?? false,
  });
  const done = { onSuccess: async () => (await invalidate(), onClose()) };
  const add = useMutation(trpc.customers.contacts.add.mutationOptions(done));
  const update = useMutation(trpc.customers.contacts.update.mutationOptions(done));
  const mutation = contact ? update : add;
  const errors = fieldErrors(mutation.error);
  const set = (k: keyof typeof values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <Modal
      open
      onClose={onClose}
      title={contact ? "Edit contact" : "Add contact"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => (contact ? update.mutate({ id: contact.id, ...values }) : add.mutate({ customerId, ...values }))}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="contact-name" required error={errors.name}>
          <Input id="contact-name" value={values.name} onChange={set("name")} />
        </Field>
        <Field label="Relationship" htmlFor="contact-rel" error={errors.relationship}>
          <LookupTextSelect
            id="contact-rel"
            listKey="CONTACT_RELATIONSHIP"
            value={values.relationship}
            onChange={(relationship) => setValues((v) => ({ ...v, relationship }))}
            placeholder="Not specified"
          />
        </Field>
        <Field label="Phone" htmlFor="contact-phone" error={errors.phone}>
          <Input id="contact-phone" type="tel" value={values.phone} onChange={set("phone")} />
        </Field>
        <Field label="Email" htmlFor="contact-email" error={errors.email}>
          <Input id="contact-email" type="email" value={values.email} onChange={set("email")} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
          <input type="checkbox" checked={values.isPrimary} onChange={(e) => setValues((v) => ({ ...v, isPrimary: e.target.checked }))} className="size-4 accent-navy" />
          Primary contact
        </label>
        <ErrorNotice error={formError(mutation.error)} className="sm:col-span-2" />
      </div>
    </Modal>
  );
}

// ---------- Addresses ----------

type AddressRow = {
  id: string;
  addressType: string;
  line1: string;
  line2: string | null;
  city: string | null;
  province: string | null;
  countryCode: string | null;
  postalCode: string | null;
  isPrimary: boolean;
};

const ZAMBIA_PROVINCES = ["Central", "Copperbelt", "Eastern", "Luapula", "Lusaka", "Muchinga", "North-Western", "Northern", "Southern", "Western"];

function AddressesPanel({ customerId, addresses, canManage }: { customerId: string; addresses: AddressRow[]; canManage: boolean }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [editing, setEditing] = useState<AddressRow | "new" | null>(null);
  const remove = useMutation(trpc.customers.addresses.remove.mutationOptions({ onSuccess: () => invalidate() }));

  return (
    <Panel>
      <PanelHeader
        title="Addresses"
        actions={
          canManage && (
            <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> Add
            </Button>
          )
        }
      />
      {addresses.length === 0 ? (
        <EmptyState icon={<MapPin className="size-6" />} title="No addresses" />
      ) : (
        <ul className="divide-y divide-line">
          {addresses.map((a) => (
            <li key={a.id} className="flex items-start justify-between gap-3 px-5 py-3">
              <div className="min-w-0 text-sm">
                <p className="text-xs text-ink-muted">
                  {a.addressType}
                  {a.isPrimary && <Badge tone="blue" className="ml-2">Primary</Badge>}
                </p>
                <p className="text-ink">{a.line1}</p>
                {a.line2 && <p className="text-ink">{a.line2}</p>}
                <p className="text-ink-muted">{[a.city, a.province, a.countryCode].filter(Boolean).join(", ")}</p>
              </div>
              {canManage && (
                <RowActions
                  onEdit={() => setEditing(a)}
                  onRemove={() => {
                    if (confirm("Remove this address?")) remove.mutate({ id: a.id });
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {remove.error && <ErrorNotice error={formError(remove.error)} className="m-5" />}
      {editing && <AddressModal customerId={customerId} address={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function AddressModal({ customerId, address, onClose }: { customerId: string; address: AddressRow | null; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [values, setValues] = useState({
    addressType: address?.addressType ?? "",
    line1: address?.line1 ?? "",
    line2: address?.line2 ?? "",
    city: address?.city ?? "",
    province: address?.province ?? "",
    countryCode: address?.countryCode ?? "ZM",
    postalCode: address?.postalCode ?? "",
    isPrimary: address?.isPrimary ?? false,
  });
  const done = { onSuccess: async () => (await invalidate(), onClose()) };
  const add = useMutation(trpc.customers.addresses.add.mutationOptions(done));
  const update = useMutation(trpc.customers.addresses.update.mutationOptions(done));
  const mutation = address ? update : add;
  const errors = fieldErrors(mutation.error);
  const set = (k: keyof typeof values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <Modal
      open
      onClose={onClose}
      title={address ? "Edit address" : "Add address"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => (address ? update.mutate({ id: address.id, ...values }) : add.mutate({ customerId, ...values }))}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="addr-type" required error={errors.addressType}>
          <LookupTextSelect
            id="addr-type"
            listKey="ADDRESS_TYPE"
            value={values.addressType}
            onChange={(addressType) => setValues((v) => ({ ...v, addressType }))}
            placeholder="Choose a type"
            allowEmpty={false}
          />
        </Field>
        <Field label="Town / city" htmlFor="addr-city" error={errors.city}>
          <Input id="addr-city" value={values.city} onChange={set("city")} />
        </Field>
        <Field label="Address line 1" htmlFor="addr-line1" required error={errors.line1} className="sm:col-span-2">
          <Input id="addr-line1" value={values.line1} onChange={set("line1")} placeholder="Plot / house number and street" />
        </Field>
        <Field label="Address line 2" htmlFor="addr-line2" error={errors.line2} className="sm:col-span-2">
          <Input id="addr-line2" value={values.line2} onChange={set("line2")} placeholder="Area, landmark" />
        </Field>
        <Field label="Province" htmlFor="addr-province" error={errors.province}>
          <Select id="addr-province" value={values.province} onChange={set("province")}>
            <option value="">—</option>
            {ZAMBIA_PROVINCES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </Field>
        <Field label="Country code" htmlFor="addr-country" error={errors.countryCode}>
          <Input id="addr-country" value={values.countryCode} onChange={set("countryCode")} maxLength={2} className="uppercase" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
          <input type="checkbox" checked={values.isPrimary} onChange={(e) => setValues((v) => ({ ...v, isPrimary: e.target.checked }))} className="size-4 accent-navy" />
          Primary address
        </label>
        <ErrorNotice error={formError(mutation.error)} className="sm:col-span-2" />
      </div>
    </Modal>
  );
}

function RowActions({ onEdit, onRemove }: { onEdit: () => void; onRemove: () => void }) {
  return (
    <div className="flex shrink-0 gap-1">
      <button onClick={onEdit} className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink" aria-label="Edit">
        <Pencil className="size-4" />
      </button>
      <button onClick={onRemove} className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-red-50 hover:text-danger" aria-label="Remove">
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}
