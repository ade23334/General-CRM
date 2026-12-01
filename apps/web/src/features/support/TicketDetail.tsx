import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Clock, MessageSquareText, PauseCircle, PlayCircle, RotateCcw, XCircle } from "lucide-react";
import { OPEN_TICKET_STATUSES, TICKET_PRIORITIES, TICKET_STATUS_LABELS, type TicketPriority, type TicketStatus } from "@mfcrm/contracts";
import { Button, ErrorNotice, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { formatDateTime, toDateInput } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import DocumentsPanel from "@/features/documents/DocumentsPanel";
import { FormErrorNotice, formError } from "@/features/settings/shared";
import { DueText, PRIORITY_LABELS, PriorityBadge, sourceLabel, StatusBadge, useInvalidateSupport, type TicketDetailData } from "./shared";

type History = TicketDetailData["history"][number];
type StatusAction = "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED" | "REOPENED";

const FIELD_LABELS: Record<string, string> = { subject: "subject", category: "category", priority: "priority", dueAt: "deadline" };
const show = (field: string, v: unknown) =>
  v == null ? "none" : field === "dueAt" ? formatDateTime(String(v)) : field === "priority" ? (PRIORITY_LABELS[v as TicketPriority] ?? String(v)) : String(v);

/** One line of history in plain words; null for events the timeline shows another way (notes). */
function describe(h: History): string | null {
  const a = h.after ?? {};
  const b = h.before ?? {};
  const m = h.metadata ?? {};
  switch (h.action) {
    case "ticket.created":
      return "logged the ticket";
    case "ticket.assigned":
      return a.assignedTo ? `assigned it to ${a.assignedTo}` : "unassigned it";
    case "ticket.escalated":
      return `escalated it to ${a.assignedTo ?? "someone"}`;
    case "ticket.status_changed":
      return `changed the status to ${TICKET_STATUS_LABELS[a.status as TicketStatus] ?? a.status}`;
    case "ticket.updated": {
      const changes = Object.keys(FIELD_LABELS)
        .filter((k) => String(b[k] ?? "") !== String(a[k] ?? ""))
        .map((k) => `${FIELD_LABELS[k]} to ${show(k, a[k])}`);
      return changes.length ? `changed the ${changes.join(", ")}` : null;
    }
    case "ticket.customer_notified":
      return m.kind === "resolved" ? "· customer texted that it's resolved" : "· customer texted the reference and deadline";
    case "ticket.customer_not_notified":
      return `· no SMS to the customer (${String(m.reason ?? "unknown reason").toLowerCase()})`;
    default:
      return null;
  }
}

function Card({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]", className)}>
      {title && <h2 className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">{title}</h2>}
      <div className="p-5">{children}</div>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2 py-1.5 text-sm">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  );
}

export default function TicketDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateSupport();
  const q = useQuery(trpc.support.get.queryOptions({ id }));
  const options = useQuery(trpc.support.options.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());
  const [note, setNote] = useState("");
  const [modal, setModal] = useState<null | "escalate" | "RESOLVED" | "REOPENED" | "CLOSED">(null);
  const [modalText, setModalText] = useState("");
  const [escalateTo, setEscalateTo] = useState("");
  const [smsNotice, setSmsNotice] = useState<string | null>(null);

  const done = () => (invalidate(), setModal(null), setModalText(""), setEscalateTo(""));
  const update = useMutation(trpc.support.update.mutationOptions({ onSuccess: () => invalidate() }));
  const assign = useMutation(trpc.support.assign.mutationOptions({ onSuccess: () => invalidate() }));
  const comment = useMutation(trpc.support.comment.mutationOptions({ onSuccess: () => (invalidate(), setNote("")) }));
  const escalate = useMutation(trpc.support.escalate.mutationOptions({ onSuccess: done }));
  const setStatus = useMutation(
    trpc.support.setStatus.mutationOptions({
      onSuccess: (r) => {
        if (r.sms) setSmsNotice(r.sms.sent ? "The customer has been sent an SMS saying their request is resolved." : `No SMS was sent to the customer: ${r.sms.reason?.toLowerCase()}.`);
        done();
      },
    }),
  );

  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorNotice error={q.error} />;
  const { ticket: t, comments, history } = q.data;
  const manage = can("support.manage");
  const open = (OPEN_TICKET_STATUSES as readonly string[]).includes(t.status);
  const statusErr = formError(setStatus.error);
  const escalateErr = formError(escalate.error);

  // Notes and changes in one timeline, oldest first. Tickets logged before the Support module existed
  // have no "created" history entry, so the logging is always shown from the ticket itself.
  const created: History = { id: "created", action: "ticket.created", createdAt: t.createdAt, actor: t.createdBy.name, before: null, after: null, metadata: null };
  const events = history.some((h) => h.action === "ticket.created") ? history : [created, ...history];
  const timeline = [
    ...comments.map((c) => ({ kind: "comment" as const, at: new Date(c.createdAt).getTime(), c })),
    ...events.map((h) => ({ kind: "event" as const, at: new Date(h.createdAt).getTime(), h, text: describe(h) })).filter((e) => e.text),
  ].sort((a, b) => a.at - b.at);

  const statusButton = (status: StatusAction, label: string, Icon: typeof PlayCircle, variant: "primary" | "secondary" = "secondary") => (
    <Button
      key={status}
      variant={variant}
      size="sm"
      className="w-full justify-start"
      loading={setStatus.isPending && setStatus.variables?.status === status}
      onClick={() => (status === "RESOLVED" || status === "REOPENED" || status === "CLOSED" ? setModal(status) : setStatus.mutate({ id: t.id, status }))}
    >
      <Icon className="size-4" aria-hidden /> {label}
    </Button>
  );

  return (
    <div className="mx-auto max-w-[1280px]">
      <PageHeader
        back={
          <Link to="/support" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> Support
          </Link>
        }
        title={t.subject}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm">{t.reference}</span>
            <StatusBadge status={t.status} />
            <PriorityBadge priority={t.priority} />
            <span className="text-sm">
              · <DueText ticket={t} />
            </span>
          </span>
        }
      />
      {smsNotice && (
        <p role="status" className="mb-4 rounded-lg bg-brand-tint px-4 py-2.5 text-sm text-ink">
          {smsNotice}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card title="Request">
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{t.description}</p>
          </Card>

          <DocumentsPanel owner={{ kind: "ticket", id: t.id, name: `${t.reference} · ${t.subject}` }} description="Evidence for this ticket, e.g. a payment receipt or a complaint letter." />

          <Card title="Notes & history">
            <ol className="space-y-4">
              {timeline.map((e) =>
                e.kind === "comment" ? (
                  <li key={`c-${e.c.id}`} className={cn("rounded-lg border px-4 py-3", e.c.isInternal ? "border-line bg-surface/60" : "border-green-200 bg-green-50")}>
                    <p className="mb-1 text-[13px] text-ink-muted">
                      <span className="font-semibold text-ink">{e.c.author}</span> · {e.c.isInternal ? "note" : "resolution"} · {formatDateTime(e.c.createdAt)}
                    </p>
                    <p className="whitespace-pre-wrap text-sm text-ink">{e.c.body}</p>
                  </li>
                ) : (
                  <li key={`h-${e.h.id}`} className="flex items-start gap-2 text-[13px] text-ink-muted">
                    <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      {e.text!.startsWith("·") ? e.text!.slice(2) : (
                        <>
                          <span className="font-medium text-ink">{e.h.actor}</span> {e.text}
                        </>
                      )}{" "}
                      · {formatDateTime(e.h.createdAt)}
                    </span>
                  </li>
                ),
              )}
            </ol>
            {manage && (
              <form
                className="mt-5 border-t border-line pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) comment.mutate({ id: t.id, body: note });
                }}
              >
                <Textarea aria-label="Add a note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an internal note (what you checked, who you spoke to…)" maxLength={4000} />
                <ErrorNotice error={comment.error} className="mt-2" />
                <div className="mt-2 flex justify-end">
                  <Button type="submit" size="sm" loading={comment.isPending} disabled={!note.trim()}>
                    <MessageSquareText className="size-4" aria-hidden /> Add note
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>

        <div className="space-y-6 lg:sticky lg:top-24">
          {manage && (
            <Card title="Actions">
              <div className="grid gap-2">
                {open && t.status !== "IN_PROGRESS" && statusButton("IN_PROGRESS", "Start working on it", PlayCircle)}
                {open && t.status !== "WAITING_FOR_CUSTOMER" && statusButton("WAITING_FOR_CUSTOMER", "Waiting for the customer", PauseCircle)}
                {open && (
                  <Button variant="secondary" size="sm" className="w-full justify-start" onClick={() => setModal("escalate")}>
                    <ArrowUpRight className="size-4" aria-hidden /> Escalate
                  </Button>
                )}
                {open && statusButton("RESOLVED", "Resolve", CheckCircle2, "primary")}
                {t.status === "RESOLVED" && statusButton("CLOSED", "Close", XCircle, "primary")}
                {!open && statusButton("REOPENED", "Reopen", RotateCcw)}
              </div>
              <ErrorNotice error={setStatus.error && !modal ? setStatus.error : null} className="mt-2" />
            </Card>
          )}

          <Card title="Details">
            <dl>
              <Detail label="Customer">
                {t.customer ? (
                  <Link to={`/customers/${t.customer.id}`} className="text-link hover:text-navy">
                    {t.customer.name}
                  </Link>
                ) : (
                  <span className="text-ink-muted">Not linked to a customer</span>
                )}
                {t.customer?.phone && <p className="text-[13px] text-ink-muted">{t.customer.phone}</p>}
              </Detail>
              <Detail label="Branch">{t.branch?.name ?? "—"}</Detail>
              <Detail label="Assigned to">
                {manage && open ? (
                  <Select aria-label="Assigned to" value={t.assignedTo?.id ?? ""} disabled={assign.isPending} onChange={(e) => assign.mutate({ id: t.id, assignedToId: e.target.value || null })} className="h-9">
                    <option value="">Unassigned</option>
                    {users.data?.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  (t.assignedTo?.name ?? "Unassigned")
                )}
              </Detail>
              <Detail label="Category">
                {manage ? (
                  <Select aria-label="Category" value={t.category} disabled={update.isPending} onChange={(e) => update.mutate({ id: t.id, category: e.target.value })} className="h-9">
                    {!options.data?.categories.includes(t.category) && <option value={t.category}>{t.category}</option>}
                    {options.data?.categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                ) : (
                  t.category
                )}
              </Detail>
              <Detail label="Priority">
                {manage ? (
                  <Select aria-label="Priority" value={t.priority} disabled={update.isPending} onChange={(e) => update.mutate({ id: t.id, priority: e.target.value as TicketPriority })} className="h-9">
                    {TICKET_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </Select>
                ) : (
                  PRIORITY_LABELS[t.priority as TicketPriority]
                )}
              </Detail>
              <Detail label="Deadline">
                <p>{t.dueAt ? formatDateTime(t.dueAt) : "None"}</p>
                {manage && open && (
                  <Input
                    type="date"
                    aria-label="Change deadline date"
                    className="mt-1 h-9"
                    value={toDateInput(t.dueAt)}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      // Keep the time of day; change the date.
                      const due = t.dueAt ? new Date(t.dueAt) : new Date();
                      const [y, m, d] = e.target.value.split("-").map(Number) as [number, number, number];
                      due.setFullYear(y, m - 1, d);
                      update.mutate({ id: t.id, dueAt: due });
                    }}
                  />
                )}
              </Detail>
              <Detail label="Came in by">{sourceLabel(t.source)}</Detail>
              <Detail label="Logged">
                {formatDateTime(t.createdAt)}
                <p className="text-[13px] text-ink-muted">by {t.createdBy.name}</p>
              </Detail>
              <Detail label="First response">{t.firstResponseAt ? formatDateTime(t.firstResponseAt) : "Not yet"}</Detail>
              {t.resolvedAt && <Detail label="Resolved">{formatDateTime(t.resolvedAt)}</Detail>}
              {t.closedAt && <Detail label="Closed">{formatDateTime(t.closedAt)}</Detail>}
            </dl>
            <ErrorNotice error={update.error ?? assign.error} className="mt-2" />
          </Card>
        </div>
      </div>

      {/* Resolve / reopen / close: a note is required to resolve or reopen. */}
      <Modal
        open={modal === "RESOLVED" || modal === "REOPENED" || modal === "CLOSED"}
        onClose={() => (setModal(null), setStatus.reset())}
        title={modal === "RESOLVED" ? "Resolve ticket" : modal === "REOPENED" ? "Reopen ticket" : "Close ticket"}
        description={
          modal === "RESOLVED"
            ? t.customer
              ? "The customer will get an SMS saying their request is resolved (unless they opted out)."
              : undefined
            : modal === "REOPENED"
              ? "The ticket gets a new deadline from now."
              : "Closing confirms nothing more is needed."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>
              Cancel
            </Button>
            <Button
              loading={setStatus.isPending}
              onClick={() => modal && modal !== "escalate" && setStatus.mutate({ id: t.id, status: modal, note: modalText.trim() || undefined })}
            >
              {modal === "RESOLVED" ? "Resolve" : modal === "REOPENED" ? "Reopen" : "Close ticket"}
            </Button>
          </>
        }
      >
        <FormErrorNotice message={statusErr.message} />
        <Field
          label={modal === "RESOLVED" ? "How was it resolved?" : modal === "REOPENED" ? "Why is it being reopened?" : "Note (optional)"}
          htmlFor="status-note"
          required={modal !== "CLOSED"}
          error={statusErr.fields.note}
        >
          <Textarea id="status-note" rows={4} value={modalText} onChange={(e) => setModalText(e.target.value)} maxLength={2000} />
        </Field>
      </Modal>

      <Modal
        open={modal === "escalate"}
        onClose={() => (setModal(null), escalate.reset())}
        title="Escalate ticket"
        description="Hand the ticket to someone more senior, such as the branch manager. They become its owner."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>
              Cancel
            </Button>
            <Button loading={escalate.isPending} disabled={!escalateTo} onClick={() => escalate.mutate({ id: t.id, assignedToId: escalateTo, reason: modalText })}>
              Escalate
            </Button>
          </>
        }
      >
        <FormErrorNotice message={escalateErr.message} />
        <div className="grid gap-4">
          <Field label="Escalate to" htmlFor="esc-to" required error={escalateErr.fields.assignedToId}>
            <Select id="esc-to" value={escalateTo} onChange={(e) => setEscalateTo(e.target.value)}>
              <option value="">Choose a person…</option>
              {users.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reason" htmlFor="esc-reason" required error={escalateErr.fields.reason}>
            <Textarea id="esc-reason" rows={3} value={modalText} onChange={(e) => setModalText(e.target.value)} maxLength={1000} placeholder="e.g. Needs approval to reverse a charge" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
