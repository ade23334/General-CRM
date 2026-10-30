import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CUSTOMER_STATUSES, type CustomerStatus } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, Field, Modal, Select, Spinner } from "@/components/ui";
import { humanize, toDateInput } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { CustomerFormFields, type CustomerFormValues } from "../CustomerFormFields";
import { fieldErrors, formError } from "../shared";
import { useInvalidateCustomers, type CustomerData } from "./common";

export function EditProfileModal({ customer, onClose }: { customer: CustomerData; onClose: () => void }) {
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

export function StatusModal({ customerId, current, onClose }: { customerId: string; current: CustomerStatus; onClose: () => void }) {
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

export function TagsModal({ customerId, current, onClose }: { customerId: string; current: string[]; onClose: () => void }) {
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
