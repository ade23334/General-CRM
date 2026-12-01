import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Ban, CheckCircle2, LifeBuoy, Link2, Phone, PhoneCall, Plus, UserRound } from "lucide-react";
import { Badge, Button, ErrorNotice, Field, Modal, Select, Textarea } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import LogActivityModal from "@/features/tasks/activities/LogActivityModal";
import TaskFormModal from "@/features/tasks/TaskFormModal";
import TasksPanel from "@/features/tasks/TasksPanel";
import TicketFormModal from "@/features/support/TicketFormModal";
import { channelLabel, contactPath, useInvalidateOmni, type ConversationItem } from "../shared";
import ContactPicker from "./ContactPicker";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

export default function ContactSidebar({ conversation }: { conversation: ConversationItem }) {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateOmni();
  const [modal, setModal] = useState<null | "link" | "log" | "task" | "consent" | "ticket">(null);
  const [reason, setReason] = useState("");
  const users = useQuery({ ...trpc.users.options.queryOptions(), enabled: can("communications.send") });
  const assign = useMutation(trpc.omnichannel.inbox.assign.mutationOptions({ onSuccess: () => invalidate() }));
  const status = useMutation(trpc.omnichannel.inbox.setStatus.mutationOptions({ onSuccess: () => invalidate() }));
  const link = useMutation(trpc.omnichannel.inbox.linkContact.mutationOptions({ onSuccess: () => (invalidate(), setModal(null)) }));
  const consent = useMutation(trpc.omnichannel.inbox.consent.set.mutationOptions({ onSuccess: () => (invalidate(), setModal(null), setReason("")) }));
  const c = conversation;
  const contact = c.contact;
  const linkDefaults = contact ? (contact.kind === "customer" ? { customerId: contact.id } : { leadId: contact.id }) : {};

  return (
    <div className="text-sm">
      <Section title="Contact">
        {contact ? (
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-tint text-navy">
              <UserRound className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <Link to={contactPath(contact)} className="font-semibold text-link hover:underline">
                {contact.name}
              </Link>
              <p className="text-xs text-ink-muted">
                {contact.kind === "customer" ? "Customer" : "Lead"} · {contact.reference}
              </p>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-ink-muted">Not linked to a customer or lead.</p>
            {can("communications.send") && (
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => setModal("link")}>
                <Link2 className="size-4" aria-hidden /> Link to customer or lead
              </Button>
            )}
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
          <span className="font-medium text-ink">{c.displayAddress}</span>
          <div className="flex gap-1">
            <a href={`tel:+${c.address}`} className="grid size-8 place-items-center rounded-lg text-link hover:bg-white" aria-label="Call" title="Call">
              <Phone className="size-4" />
            </a>
            {contact && can("tasks.manage") && (
              <button onClick={() => setModal("log")} className="grid size-8 place-items-center rounded-lg text-link hover:bg-white" aria-label="Log call" title="Log call">
                <PhoneCall className="size-4" />
              </button>
            )}
          </div>
        </div>
      </Section>

      <Section title={`${channelLabel(c.channel)} consent`}>
        {c.optedOut ? (
          <Badge tone="red">
            <Ban className="mr-1 size-3" aria-hidden /> Opted out
          </Badge>
        ) : (
          <Badge tone="green">
            <CheckCircle2 className="mr-1 size-3" aria-hidden /> Can receive messages
          </Badge>
        )}
        {can("communications.manage") && (
          <button onClick={() => setModal("consent")} className="ml-2 text-xs font-medium text-link hover:underline">
            {c.optedOut ? "Re-subscribe" : "Opt out"}
          </button>
        )}
        {c.channel === "WHATSAPP" && (
          <p className="mt-2 text-xs text-ink-muted">{c.windowOpen ? "24-hour reply window is open." : "24-hour window closed — templates only."}</p>
        )}
      </Section>

      <Section title="Conversation">
        <Field label="Assigned to">
          <Select
            value={c.assignedTo?.id ?? ""}
            disabled={!can("communications.send") || assign.isPending}
            onChange={(e) => assign.mutate({ id: c.id, userId: e.target.value || null })}
          >
            <option value="">Unassigned</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        {can("communications.send") && (
          <Button variant="secondary" size="sm" className="mt-3 w-full" loading={status.isPending} onClick={() => status.mutate({ id: c.id, status: c.status === "OPEN" ? "CLOSED" : "OPEN" })}>
            {c.status === "OPEN" ? "Close conversation" : "Reopen conversation"}
          </Button>
        )}
        <ErrorNotice error={assign.error ?? status.error} className="mt-2" />
      </Section>

      {can("support.manage") && (
        <Section title="Support">
          <p className="text-xs text-ink-muted">
            {contact?.kind === "customer" ? "Log a query or complaint from this conversation as a support ticket." : "Log a ticket from this conversation. It won't be linked to a customer until this number is linked to one."}
          </p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => setModal("ticket")}>
            <LifeBuoy className="size-4" aria-hidden /> Create ticket
          </Button>
        </Section>
      )}

      {contact && can("tasks.read") && (
        <Section title="Tasks">
          <TasksPanel {...linkDefaults} title="Open tasks" />
          {can("tasks.manage") && (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setModal("task")}>
              <Plus className="size-4" aria-hidden /> Add task
            </Button>
          )}
        </Section>
      )}

      <Modal open={modal === "link"} onClose={() => setModal(null)} title="Link to customer or lead" description="Messages in this thread will also appear on their page.">
        <ContactPicker autoFocus onPick={(p) => link.mutate({ id: c.id, customerId: p.kind === "customer" ? p.id : "", leadId: p.kind === "lead" ? p.id : "" })} />
        <ErrorNotice error={link.error} className="mt-3" />
      </Modal>

      <Modal
        open={modal === "consent"}
        onClose={() => setModal(null)}
        title={c.optedOut ? "Re-subscribe this number?" : "Opt this number out?"}
        description={
          c.optedOut
            ? "Only do this if the person asked to receive messages again."
            : "They won't receive bulk or marketing messages on this channel. Recorded in the audit log."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>
              Cancel
            </Button>
            <Button
              variant={c.optedOut ? "primary" : "danger"}
              loading={consent.isPending}
              disabled={reason.trim().length < 3}
              onClick={() => consent.mutate({ channel: c.channel, address: c.address, status: c.optedOut ? "OPTED_IN" : "OPTED_OUT", reason })}
            >
              {c.optedOut ? "Re-subscribe" : "Opt out"}
            </Button>
          </>
        }
      >
        <Field label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Asked by phone on 30 Oct" className="min-h-16" />
        </Field>
        <ErrorNotice error={consent.error} className="mt-3" />
      </Modal>

      {modal === "log" && (
        <LogActivityModal defaults={{ ...linkDefaults, type: "CALL", subject: `Call with ${contact?.name ?? c.displayAddress}` }} onClose={() => setModal(null)} onLogged={() => invalidate()} />
      )}
      {modal === "task" && <TaskFormModal defaults={{ ...linkDefaults, type: "CALL", title: `Follow up with ${contact?.name ?? c.displayAddress}` }} onClose={() => setModal(null)} />}
      {modal === "ticket" && <TicketFormModal defaults={{ conversationId: c.id, contactName: contact?.name ?? c.displayAddress }} onClose={() => setModal(null)} />}
    </div>
  );
}
