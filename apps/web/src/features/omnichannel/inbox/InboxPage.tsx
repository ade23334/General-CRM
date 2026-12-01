import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Inbox, MessageSquarePlus, PanelRightOpen } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Input, Select, Spinner } from "@/components/ui";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ChannelIcon, channelLabel, shortTime, type ConversationItem } from "../shared";
import ContactSidebar from "./ContactSidebar";
import NewMessageModal from "./NewMessageModal";
import { Composer, MessageList } from "./Thread";

type Filter = "all" | "unread" | "mine" | "unassigned" | "closed";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "mine", label: "Mine" },
  { id: "unassigned", label: "Unassigned" },
  { id: "closed", label: "Closed" },
];

function ConversationRow({ c, active, onSelect }: { c: ConversationItem; active: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      className={cn("flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors hover:bg-surface", active && "bg-brand-tint hover:bg-brand-tint")}
    >
      <ChannelIcon channel={c.channel} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className={cn("truncate text-sm", c.unreadCount ? "font-semibold text-ink" : "font-medium text-ink")}>{c.name ?? c.displayAddress}</p>
          <span className="shrink-0 text-[11px] text-ink-muted">{shortTime(c.lastMessageAt)}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className={cn("truncate text-xs", c.unreadCount ? "text-ink" : "text-ink-muted")}>{c.preview ?? "No messages yet"}</p>
          {c.unreadCount > 0 && <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-brand-red px-1.5 text-[11px] font-semibold text-white">{c.unreadCount}</span>}
        </div>
        {(c.optedOut || !c.contact) && (
          <div className="mt-1 flex gap-1">
            {!c.contact && <Badge>Unknown number</Badge>}
            {c.optedOut && <Badge tone="red">Opted out</Badge>}
          </div>
        )}
      </div>
    </button>
  );
}

export default function InboxPage() {
  const trpc = useTRPC();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("c") ?? "";
  const [filter, setFilter] = useState<Filter>("all");
  const [channel, setChannel] = useState<"" | "SMS" | "WHATSAPP">("");
  const [search, setSearch] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const term = useDebounced(search.trim());

  const list = useQuery({
    ...trpc.omnichannel.inbox.conversations.queryOptions({
      page: 1,
      pageSize: 50,
      search: term || undefined,
      channel: channel || undefined,
      status: filter === "closed" ? "CLOSED" : "OPEN",
      assigned: filter === "mine" ? "me" : filter === "unassigned" ? "unassigned" : "any",
      unreadOnly: filter === "unread",
    }),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
  });
  const selected = useQuery({ ...trpc.omnichannel.inbox.conversation.queryOptions({ id: selectedId }), enabled: !!selectedId, refetchInterval: 10_000 });
  const markRead = useMutation(trpc.omnichannel.inbox.markRead.mutationOptions());

  const select = (id: string) => setParams((p) => (id ? (p.set("c", id), p) : (p.delete("c"), p)), { replace: false });
  const unread = selected.data?.unreadCount ?? 0;
  useEffect(() => {
    if (selectedId && unread > 0) markRead.mutate({ id: selectedId }, { onSuccess: () => list.refetch() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, unread]);

  return (
    <div className="grid h-[calc(100dvh-19rem)] min-h-[320px] overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] md:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)_300px]">
      {/* Conversation list */}
      <aside className={cn("flex min-h-0 flex-col border-r border-line", selectedId && "hidden md:flex")}>
        <div className="space-y-2 border-b border-line p-3">
          <div className="flex gap-2">
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or number" className="h-9" />
            {can("communications.send") && (
              <Button size="sm" className="h-9 shrink-0" onClick={() => setShowNew(true)} aria-label="New message" title="New message">
                <MessageSquarePlus className="size-4" />
              </Button>
            )}
          </div>
          <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs", filter === f.id ? "bg-navy text-white" : "text-ink-muted hover:bg-surface hover:text-ink")}
              >
                {f.label}
                {f.id === "unread" && list.data?.unreadTotal ? ` ${list.data.unreadTotal}` : ""}
              </button>
            ))}
            <Select aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)} className="ml-auto h-7 w-auto shrink-0 py-0 text-xs">
              <option value="">All channels</option>
              <option value="SMS">SMS</option>
              <option value="WHATSAPP">WhatsApp</option>
            </Select>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.isPending ? (
            <Spinner />
          ) : list.isError ? (
            <ErrorNotice error={list.error} className="m-3" />
          ) : list.data.items.length === 0 ? (
            <EmptyState icon={<Inbox className="size-8" />} title="No conversations" description={filter === "all" && !term ? "Messages customers send and replies you start appear here." : "Nothing matches these filters."} />
          ) : (
            list.data.items.map((c) => <ConversationRow key={c.id} c={c} active={c.id === selectedId} onSelect={() => select(c.id)} />)
          )}
        </div>
      </aside>

      {/* Thread */}
      <section className={cn("flex min-h-0 flex-col", !selectedId && "hidden md:flex")}>
        {!selectedId ? (
          <div className="grid flex-1 place-items-center bg-surface/40">
            <EmptyState icon={<Inbox className="size-8" />} title="Select a conversation" description="Choose a thread on the left, or start a new message." />
          </div>
        ) : selected.isPending ? (
          <Spinner />
        ) : selected.isError ? (
          <ErrorNotice error={selected.error} className="m-4" />
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4">
              <button onClick={() => select("")} className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface md:hidden" aria-label="Back">
                <ArrowLeft className="size-4" />
              </button>
              <ChannelIcon channel={selected.data.channel} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-ink">{selected.data.name ?? selected.data.displayAddress}</p>
                <p className="truncate text-xs text-ink-muted">
                  {channelLabel(selected.data.channel)} · {selected.data.displayAddress}
                  {selected.data.assignedTo ? ` · ${selected.data.assignedTo.name}` : ""}
                </p>
              </div>
              {selected.data.status === "CLOSED" && <Badge>Closed</Badge>}
              <button
                onClick={() => setShowDetails((v) => !v)}
                className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface xl:hidden"
                aria-label="Contact details"
                title="Contact details"
              >
                <PanelRightOpen className="size-4" />
              </button>
            </header>
            {showDetails && (
              <div className="max-h-[50%] overflow-y-auto border-b border-line xl:hidden">
                <ContactSidebar conversation={selected.data} />
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto bg-surface/40">
              <MessageList conversation={selected.data} />
            </div>
            <Composer key={selected.data.id} conversation={selected.data} />
          </>
        )}
      </section>

      {/* Contact details */}
      <aside className="hidden min-h-0 overflow-y-auto border-l border-line xl:block">
        {selected.data ? <ContactSidebar conversation={selected.data} /> : <p className="p-4 text-sm text-ink-muted">Contact details appear here.</p>}
      </aside>

      {showNew && <NewMessageModal onClose={() => setShowNew(false)} onCreated={(id) => select(id)} />}
    </div>
  );
}
