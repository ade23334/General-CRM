import { useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { AlertCircle, Check, CheckCheck, Clock, MessageSquareText, Phone } from "lucide-react";
import type { AppRouter } from "@mfcrm/api/router";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type Outputs = inferRouterOutputs<AppRouter>["omnichannel"]["inbox"];
export type ConversationItem = Outputs["conversations"]["items"][number];
export type MessageItem = Outputs["messages"]["items"][number];
export type TemplateItem = Outputs["templates"]["list"][number];
export type Channel = "SMS" | "WHATSAPP";

export function useInvalidateOmni() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  return () => qc.invalidateQueries(trpc.omnichannel.pathFilter());
}

/** WhatsApp-style glyph drawn with a speech bubble so we don't ship a brand logo. */
export function ChannelIcon({ channel, className }: { channel: Channel | string; className?: string }) {
  if (channel === "WHATSAPP") {
    return (
      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full bg-[#25d366] text-white", className)} title="WhatsApp" aria-label="WhatsApp">
        <MessageSquareText className="size-3.5" aria-hidden />
      </span>
    );
  }
  if (channel === "PHONE") {
    return (
      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full bg-chart-3 text-white", className)} title="Call" aria-label="Call">
        <Phone className="size-3.5" aria-hidden />
      </span>
    );
  }
  return (
    <span className={cn("grid size-6 shrink-0 place-items-center rounded-full bg-navy text-[9px] font-bold text-white", className)} title="SMS" aria-label="SMS">
      SMS
    </span>
  );
}

export const channelLabel = (c: string) => (c === "WHATSAPP" ? "WhatsApp" : c === "SMS" ? "SMS" : c);

/** Delivery status ticks for outbound messages. */
export function StatusTicks({ status, className }: { status: string; className?: string }) {
  const base = cn("inline size-3.5", className);
  switch (status) {
    case "QUEUED":
      return <Clock className={base} aria-label="Queued" />;
    case "SENT":
      return <Check className={base} aria-label="Sent" />;
    case "DELIVERED":
      return <CheckCheck className={base} aria-label="Delivered" />;
    case "READ":
      return <CheckCheck className={cn(base, "text-sky-300")} aria-label="Read" />;
    case "FAILED":
    case "CANCELLED":
      return <AlertCircle className={cn(base, "text-red-300")} aria-label={status === "FAILED" ? "Failed" : "Cancelled"} />;
    default:
      return null;
  }
}

export const statusLabel: Record<string, string> = {
  QUEUED: "Sending…",
  SENT: "Sent",
  DELIVERED: "Delivered",
  READ: "Read",
  FAILED: "Failed",
  CANCELLED: "Not sent",
  UNKNOWN: "Unknown",
};

const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** "14:05" today, "Yesterday", "28 Oct" otherwise. */
export function shortTime(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = new Date(d);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return timeFmt.format(date);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (date.toDateString() === y.toDateString()) return "Yesterday";
  return dayFmt.format(date);
}

export function dayHeading(d: Date | string) {
  const date = new Date(d);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (date.toDateString() === y.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export const contactPath = (c: { kind: "customer" | "lead"; id: string }) => `/${c.kind}s/${c.id}`;
