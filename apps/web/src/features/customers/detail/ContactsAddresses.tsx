import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MapPin, Phone, Plus, UserRound } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { LookupTextSelect } from "../../leads/lookups";
import { fieldErrors, formError } from "../shared";
import { RowActions, useInvalidateCustomers, type AddressRow, type ContactRow } from "./common";

export function ContactsPanel({ customerId, contacts, canManage }: { customerId: string; contacts: ContactRow[]; canManage: boolean }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [editing, setEditing] = useState<ContactRow | "new" | null>(null);
  const remove = useMutation(trpc.customers.contacts.remove.mutationOptions({ onSuccess: () => invalidate() }));

  return (
    <Panel>
      <PanelHeader
        title="Contacts"
        description="Next of kin, guarantors, references and business contacts."
        actions={
          canManage && (
            <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> Add
            </Button>
          )
        }
      />
      {contacts.length === 0 ? (
        <EmptyState icon={<UserRound className="size-6" />} title="No contacts" description="Add a next of kin and two references." />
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

export function ContactModal({
  customerId,
  contact,
  defaultRelationship,
  onClose,
}: {
  customerId: string;
  contact: ContactRow | null;
  defaultRelationship?: string;
  onClose: () => void;
}) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [values, setValues] = useState({
    name: contact?.name ?? "",
    relationship: contact?.relationship ?? defaultRelationship ?? "",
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

const ZAMBIA_PROVINCES = ["Central", "Copperbelt", "Eastern", "Luapula", "Lusaka", "Muchinga", "North-Western", "Northern", "Southern", "Western"];

export function AddressesPanel({ customerId, addresses, canManage }: { customerId: string; addresses: AddressRow[]; canManage: boolean }) {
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

export function AddressModal({ customerId, address, onClose }: { customerId: string; address: AddressRow | null; onClose: () => void }) {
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
