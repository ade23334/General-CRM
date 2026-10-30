import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Ban, Phone, RotateCcw, Send } from "lucide-react";
import { smsSegments, SMS_MAX_SEGMENTS, WHATSAPP_MAX_CHARS } from "@mfcrm/contracts";
import { Button, ErrorNotice, Modal, Select, Spinner, Textarea } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { channelLabel, dayHeading, StatusTicks, statusLabel, useInvalidateOmni, type ConversationItem, type MessageItem } from "../shared";

type CallRow = { kind: "call"; id: string; at: Date; subject: string; outcome: string | null; durationMinutes: number | null; by: string };
type Row = { kind: "message"; at: Date; m: MessageItem } | CallRow;

function Bubble({ m, onRetry, retrying }: { m: MessageItem; onRetry: () => void; retrying: boolean }) {
  const out = m.direction === "OUTBOUND";
  const failed = m.status === "FAILED" || m.status === "CANCELLED";
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[85%] sm:max-w-[70%]")}>
        <div
          className={cn(
            "whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm",
            out ? "rounded-br-md bg-navy text-white" : "rounded-bl-md border border-line bg-white text-ink",
            failed && "bg-[#5a1a22]",
            m.system && "italic opacity-90",
          )}
        >
          {m.body}
          <div className={cn("mt-1 flex items-center justify-end gap-1 text-[11px]", out ? "text-white/70" : "text-ink-muted")}>
            {m.template && <span className="mr-1 truncate">{m.template.name} ·</span>}
            {m.broadcastId && <span className="mr-1">Bulk ·</span>}
            <span title={formatDateTime(m.createdAt)}>{new Date(m.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
            {out && <StatusTicks status={m.status} />}
          </div>
        </div>
        {out && (
          <p className={cn("mt-0.5 px-1 text-right text-[11px]", failed ? "text-danger" : "text-ink-muted")}>
            {failed ? (
              <>
                {statusLabel[m.status]}
                {m.errorMessage ? `: ${m.errorMessage}` : ""}
                {m.status === "FAILED" && (
                  <button onClick={onRetry} disabled={retrying} className="ml-2 inline-flex items-center gap-0.5 font-medium text-link hover:underline">
                    <RotateCcw className="size-3" aria-hidden /> Retry
                  </button>
                )}
              </>
            ) : (
              <>
                {m.sender ? `${m.sender} · ` : ""}
                {statusLabel[m.status]}
                {m.segments && m.segments > 1 ? ` · ${m.segments} SMS` : ""}
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

function CallRowView({ c }: { c: CallRow }) {
  return (
    <div className="flex justify-center">
      <div className="flex max-w-[85%] items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-ink-muted">
        <Phone className="size-3.5 text-chart-3" aria-hidden />
        <span className="font-medium text-ink">{c.subject}</span>
        {c.outcome && <span className="truncate">· {c.outcome}</span>}
        {c.durationMinutes ? <span>· {c.durationMinutes} min</span> : null}
        <span>· {c.by}</span>
      </div>
    </div>
  );
}

export function MessageList({ conversation }: { conversation: ConversationItem }) {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateOmni();
  const bottomRef = useRef<HTMLDivElement>(null);
  const messages = useInfiniteQuery({
    ...trpc.omnichannel.inbox.messages.infiniteQueryOptions(
      { conversationId: conversation.id, limit: 40 },
      { getNextPageParam: (last) => last.nextCursor ?? undefined },
    ),
    refetchInterval: 10_000,
  });
  const contact = conversation.contact;
  const calls = useQuery({
    ...trpc.tasks.activities.list.queryOptions({
      page: 1,
      pageSize: 50,
      type: "CALL",
      customerId: contact?.kind === "customer" ? contact.id : undefined,
      leadId: contact?.kind === "lead" ? contact.id : undefined,
    }),
    enabled: !!contact && can("tasks.read"),
  });
  const retry = useMutation(trpc.omnichannel.inbox.retry.mutationOptions({ onSuccess: () => invalidate() }));

  const rows = useMemo<Row[]>(() => {
    const ms: Row[] = (messages.data?.pages ?? []).flatMap((p) => p.items).map((m) => ({ kind: "message" as const, at: new Date(m.createdAt), m }));
    const oldest = ms.length ? ms[ms.length - 1]!.at : new Date();
    const cs: Row[] = (calls.data?.items ?? [])
      .filter((a) => new Date(a.occurredAt) >= oldest || !messages.hasNextPage)
      .map((a) => ({ kind: "call" as const, id: a.id, at: new Date(a.occurredAt), subject: a.subject, outcome: a.outcome, durationMinutes: a.durationMinutes, by: a.createdBy.name }));
    return [...ms, ...cs].sort((a, b) => a.at.getTime() - b.at.getTime());
  }, [messages.data, calls.data, messages.hasNextPage]);

  const newestId = messages.data?.pages[0]?.items[0]?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [newestId, conversation.id]);

  if (messages.isPending) return <Spinner />;
  if (messages.isError) return <ErrorNotice error={messages.error} className="m-4" />;

  let lastDay = "";
  return (
    <div className="space-y-2 px-3 py-4 sm:px-5">
      {messages.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" onClick={() => messages.fetchNextPage()} loading={messages.isFetchingNextPage}>
            Load earlier messages
          </Button>
        </div>
      )}
      {rows.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No messages yet. Say hello below.</p>}
      {rows.map((r) => {
        const day = r.at.toDateString();
        const heading = day !== lastDay ? dayHeading(r.at) : null;
        lastDay = day;
        return (
          <Fragment key={r.kind === "message" ? r.m.id : `call-${r.id}`}>
            {heading && (
              <div className="flex items-center gap-3 py-2">
                <span className="h-px flex-1 bg-line" />
                <span className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">{heading}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
            )}
            {r.kind === "message" ? (
              <Bubble m={r.m} onRetry={() => retry.mutate({ messageId: r.m.id })} retrying={retry.isPending} />
            ) : (
              <CallRowView c={r} />
            )}
          </Fragment>
        );
      })}
      <ErrorNotice error={retry.error} />
      <div ref={bottomRef} />
    </div>
  );
}

/** Message composer. Pass `conversation` to reply, or `newTarget` to start a thread. */
export function Composer({
  conversation,
  newTarget,
  onSent,
}: {
  conversation?: ConversationItem;
  newTarget?: { channel: "SMS" | "WHATSAPP"; to: string; customerId?: string; leadId?: string; optedOut?: boolean };
  onSent?: (conversationId: string) => void;
}) {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateOmni();
  const channel = conversation?.channel ?? newTarget?.channel ?? "SMS";
  const optedOut = conversation?.optedOut ?? newTarget?.optedOut ?? false;
  const windowOpen = conversation ? conversation.windowOpen : channel !== "WHATSAPP";
  const [body, setBody] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [confirmOptOut, setConfirmOptOut] = useState(false);
  const templates = useQuery(trpc.omnichannel.inbox.templates.list.queryOptions({ channel }));
  const template = templates.data?.find((t) => t.id === templateId);
  const waTemplate = channel === "WHATSAPP" && !!template?.whatsappTemplateName;
  const sending = useMutation(
    trpc.omnichannel.inbox.send.mutationOptions({
      onSuccess: (r) => {
        setBody("");
        setTemplateId("");
        setConfirmOptOut(false);
        invalidate();
        onSent?.(r.conversationId);
      },
      onError: (e) => {
        if (e.data?.code === "PRECONDITION_FAILED") setConfirmOptOut(true);
      },
    }),
  );

  if (!can("communications.send")) {
    return <p className="border-t border-line px-4 py-3 text-sm text-ink-muted">You can read this conversation but not reply.</p>;
  }

  const seg = channel === "SMS" ? smsSegments(body) : null;
  const tooLong = seg ? seg.segments > SMS_MAX_SEGMENTS : body.length > WHATSAPP_MAX_CHARS;
  const blockedByWindow = channel === "WHATSAPP" && !windowOpen && !waTemplate;
  const marketingBlocked = optedOut && template?.category === "MARKETING";
  const canSend = (body.trim().length > 0 || !!templateId) && !tooLong && !blockedByWindow && !marketingBlocked && !sending.isPending;

  const submit = (acknowledgeOptOut = false) => {
    if (!canSend && !acknowledgeOptOut) return;
    sending.mutate({
      conversationId: conversation?.id,
      channel: conversation ? undefined : newTarget?.channel,
      to: conversation ? undefined : newTarget?.to,
      customerId: conversation ? undefined : newTarget?.customerId,
      leadId: conversation ? undefined : newTarget?.leadId,
      body: body.trim() ? body : undefined,
      templateId: templateId || undefined,
      acknowledgeOptOut,
    });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="border-t border-line bg-white">
      {channel === "WHATSAPP" && !windowOpen && (
        <p className="flex items-start gap-2 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          The 24-hour WhatsApp window is closed. Choose an approved WhatsApp template to message this customer.
        </p>
      )}
      {optedOut && (
        <p className="flex items-start gap-2 bg-red-50 px-4 py-2 text-xs text-danger">
          <Ban className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          This number has opted out of {channelLabel(channel)}. Marketing is blocked; only send service messages they need.
        </p>
      )}
      <div className="space-y-2 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Template"
            value={templateId}
            onChange={(e) => {
              const t = templates.data?.find((x) => x.id === e.target.value);
              setTemplateId(e.target.value);
              setBody(t ? t.body : "");
            }}
            className="h-8 w-auto max-w-64 text-[13px]"
          >
            <option value="">{templates.data?.length ? "Use a template…" : "No templates"}</option>
            {templates.data?.map((t) => (
              <option key={t.id} value={t.id} disabled={optedOut && t.category === "MARKETING"}>
                {t.name}
                {t.category === "MARKETING" ? " (marketing)" : ""}
              </option>
            ))}
          </Select>
          {templateId && <span className="text-xs text-ink-muted">Variables like {"{{first_name}}"} are filled in when sent.</span>}
        </div>
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={onKey}
          readOnly={waTemplate}
          placeholder={blockedByWindow ? "Choose an approved WhatsApp template" : `Write a ${channelLabel(channel)} message…`}
          className="min-h-20 resize-y"
          aria-label="Message"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={cn("text-xs", tooLong ? "text-danger" : "text-ink-muted")}>
            {seg ? (
              <>
                {seg.segments} SMS · {seg.remainingInSegment} left
                {seg.encoding === "UCS-2" && <span className="text-amber-700"> · special characters make each SMS shorter</span>}
                {tooLong && ` · max ${SMS_MAX_SEGMENTS} SMS`}
              </>
            ) : (
              `${body.length.toLocaleString()} / ${WHATSAPP_MAX_CHARS.toLocaleString()}`
            )}
            <span className="hidden sm:inline"> · Ctrl+Enter to send</span>
          </p>
          <Button onClick={() => submit()} disabled={!canSend} loading={sending.isPending}>
            {!sending.isPending && <Send className="size-4" aria-hidden />} Send {channelLabel(channel)}
          </Button>
        </div>
        {sending.error && sending.error.data?.code !== "PRECONDITION_FAILED" && <ErrorNotice error={sending.error} />}
      </div>
      <Modal
        open={confirmOptOut}
        onClose={() => setConfirmOptOut(false)}
        title="Send to an opted-out number?"
        description="This person asked not to receive messages. Only continue for a service message they need, such as a payment or account notice."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOptOut(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => submit(true)} loading={sending.isPending}>
              Send service message
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">Sending is recorded in the audit log.</p>
      </Modal>
    </div>
  );
}
