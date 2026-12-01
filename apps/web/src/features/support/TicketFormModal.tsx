import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { TICKET_PRIORITIES, TICKET_SOURCE_LABELS, TICKET_SOURCES, type TicketPriority, type TicketSource } from "@mfcrm/contracts";
import { Button, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "@/features/settings/shared";
import { RecordPicker } from "@/features/tasks/TaskFormModal";
import { hoursLabel, PRIORITY_LABELS, useInvalidateSupport } from "./shared";

export interface TicketDefaults {
  /** From an inbox conversation: the server links its customer and branch and quotes the latest message. */
  conversationId?: string;
  contactName?: string;
  customer?: { id: string; name: string };
}

export default function TicketFormModal({ defaults, onClose, onCreated }: { defaults?: TicketDefaults; onClose: () => void; onCreated?: (id: string) => void }) {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const invalidate = useInvalidateSupport();
  const options = useQuery(trpc.support.options.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());
  const branches = useQuery({ ...trpc.branches.options.queryOptions(), enabled: !defaults?.conversationId });
  const fromConversation = !!defaults?.conversationId;

  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(defaults?.customer ?? null);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("NORMAL");
  const [source, setSource] = useState<TicketSource>("WALK_IN");
  const [branchId, setBranchId] = useState("");
  const [assignee, setAssignee] = useState("");
  const [description, setDescription] = useState("");
  const [sms, setSms] = useState<{ sent: boolean; reason?: string } | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  const create = useMutation(
    trpc.support.create.mutationOptions({
      onSuccess: async (r) => {
        await invalidate();
        setSms(r.sms);
        setCreatedId(r.id);
        onCreated?.(r.id);
      },
    }),
  );
  const err = formError(create.error);
  const sla = options.data?.sla;

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate({
      subject,
      category,
      priority,
      description,
      source: fromConversation ? undefined : source,
      customerId: customer?.id,
      branchId: !customer && branchId ? branchId : undefined,
      assignedToId: assignee || undefined,
      conversationId: defaults?.conversationId,
    });
  }

  // After saving: say whether the customer was texted, then go to the ticket.
  if (createdId) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Ticket logged"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => (onClose(), navigate(`/support/${createdId}`))}>Open ticket</Button>
          </>
        }
      >
        <p className="text-sm text-ink">
          {sms?.sent ? "The customer will get an SMS with the ticket reference and when to expect a reply." : `No SMS was sent to the customer: ${sms?.reason?.toLowerCase() ?? "unknown reason"}.`}
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="New support ticket"
      description={fromConversation ? `From the conversation with ${defaults?.contactName ?? "this contact"}. Their latest message is added to the description.` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="ticket-form" loading={create.isPending} disabled={!can("support.manage")}>
            Log ticket
          </Button>
        </>
      }
    >
      <form id="ticket-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <FormErrorNotice message={err.message} />
        {!fromConversation && (
          <Field label="Customer" htmlFor="t-customer" hint="Leave empty for someone who isn't a customer yet." className="sm:col-span-2">
            <RecordPicker kind="customer" value={customer} onChange={setCustomer} />
          </Field>
        )}
        <Field label="Subject" htmlFor="t-subject" required error={err.fields.subject} className="sm:col-span-2">
          <Input id="t-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="e.g. Repayment not showing on loan balance" />
        </Field>
        <Field label="Category" htmlFor="t-category" required error={err.fields.category}>
          <Select id="t-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Choose…</option>
            {options.data?.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" htmlFor="t-priority">
          <Select id="t-priority" value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
                {sla ? ` — due in ${hoursLabel(sla[p])}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        {!fromConversation && (
          <Field label="How did they contact us?" htmlFor="t-source">
            <Select id="t-source" value={source} onChange={(e) => setSource(e.target.value as TicketSource)}>
              {TICKET_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {TICKET_SOURCE_LABELS[s]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!fromConversation && !customer && (
          <Field label="Branch" htmlFor="t-branch" hint="A customer's ticket goes to their branch automatically.">
            <Select id="t-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">My branch</option>
              {branches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Assign to" htmlFor="t-assignee" hint="Leave unassigned to put it in the team queue.">
          <Select id="t-assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Unassigned</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description" htmlFor="t-description" required error={err.fields.description} className="sm:col-span-2">
          <Textarea id="t-description" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} placeholder="What the customer needs, account or loan details, what has been tried…" />
        </Field>
        {(customer || fromConversation) && (
          <p className="text-[13px] text-ink-muted sm:col-span-2">The customer gets an SMS with the reference and deadline (unless they opted out of SMS).</p>
        )}
      </form>
    </Modal>
  );
}
