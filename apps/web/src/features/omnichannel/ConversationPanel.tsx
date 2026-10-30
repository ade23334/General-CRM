import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, MessageSquareText } from "lucide-react";
import { EmptyState, ErrorNotice, Panel, Spinner } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Composer, MessageList } from "./inbox/Thread";
import { ChannelIcon, channelLabel } from "./shared";

/** Messages with a customer or lead, embedded on their page: pick a channel, read the thread, reply. */
export default function ConversationPanel({ customerId, leadId, compact }: { customerId?: string; leadId?: string; compact?: boolean }) {
  const trpc = useTRPC();
  const can = useCan();
  const [channel, setChannel] = useState<"SMS" | "WHATSAPP">("SMS");
  const info = useQuery({
    ...trpc.omnichannel.inbox.contactMessages.queryOptions(customerId ? { customerId } : { leadId: leadId ?? "" }),
    enabled: can("communications.read") && !!(customerId || leadId),
    refetchInterval: 15_000,
  });

  if (!can("communications.read")) return null;

  const conversation = info.data?.conversations.find((c) => c.channel === channel && (!info.data.phone || c.address === info.data.phone)) ?? info.data?.conversations.find((c) => c.channel === channel);
  const unread = (ch: string) => info.data?.conversations.filter((c) => c.channel === ch).reduce((n, c) => n + c.unreadCount, 0) ?? 0;

  return (
    <Panel className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h2 className="text-base font-semibold text-ink">Messages</h2>
        <div className="flex items-center gap-1">
          {(["SMS", "WHATSAPP"] as const).map((ch) => (
            <button
              key={ch}
              onClick={() => setChannel(ch)}
              className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs", channel === ch ? "bg-brand-tint font-medium text-navy" : "text-ink-muted hover:bg-surface")}
            >
              <ChannelIcon channel={ch} className="size-4" /> {channelLabel(ch)}
              {unread(ch) > 0 && <span className="rounded-full bg-brand-red px-1.5 text-[10px] font-semibold text-white">{unread(ch)}</span>}
            </button>
          ))}
          {conversation && (
            <Link to={`/omnichannel?c=${conversation.id}`} className="ml-1 grid size-7 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-link" title="Open in inbox" aria-label="Open in inbox">
              <ExternalLink className="size-3.5" />
            </Link>
          )}
        </div>
      </div>
      {info.isPending ? (
        <Spinner />
      ) : info.isError ? (
        <ErrorNotice error={info.error} className="m-4" />
      ) : !info.data.phone && !conversation ? (
        <EmptyState icon={<MessageSquareText className="size-7" />} title="No phone number" description="Add a phone number to message this contact." />
      ) : (
        <>
          <div className={cn("overflow-y-auto bg-surface/40", compact ? "max-h-72" : "max-h-[28rem]")}>
            {conversation ? (
              <MessageList conversation={conversation} />
            ) : (
              <p className="px-5 py-8 text-center text-sm text-ink-muted">No {channelLabel(channel)} messages with this contact yet.</p>
            )}
          </div>
          {conversation ? (
            <Composer key={conversation.id} conversation={conversation} />
          ) : (
            info.data.phone && (
              <Composer
                key={`new-${channel}`}
                newTarget={{ channel, to: info.data.phone, customerId, leadId, optedOut: info.data.optedOut[channel] }}
                onSent={() => info.refetch()}
              />
            )
          )}
        </>
      )}
    </Panel>
  );
}
