import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import { AlertTriangle, CheckCheck, MessageSquare } from "lucide-react";
import { NOTIFICATION_DELIVERY_STATUS_LABELS, type NotificationDeliveryStatus } from "@mfcrm/contracts";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type Out = inferRouterOutputs<AppRouter>["notifications"];
export type NotificationItem = Out["list"]["items"][number];
export type DeliveryItem = Out["deliveries"]["items"][number];

/** "5 min ago", "yesterday", "3 days ago". */
export function timeAgo(d: Date | string) {
  const ms = Date.now() - new Date(d).getTime();
  const fmt = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  if (ms < 60_000) return "just now";
  if (ms < 3_600_000) return fmt.format(-Math.round(ms / 60_000), "minute");
  if (ms < 86_400_000) return fmt.format(-Math.round(ms / 3_600_000), "hour");
  if (ms < 30 * 86_400_000) return fmt.format(-Math.round(ms / 86_400_000), "day");
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function useInvalidateNotifications() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: trpc.notifications.pathKey() });
}

export function useMarkRead() {
  const trpc = useTRPC();
  const invalidate = useInvalidateNotifications();
  return useMutation(trpc.notifications.markRead.mutationOptions({ onSettled: invalidate }));
}

export function useMarkAllRead() {
  const trpc = useTRPC();
  const invalidate = useInvalidateNotifications();
  return useMutation(trpc.notifications.markAllRead.mutationOptions({ onSettled: invalidate }));
}

/** The state of the SMS copy, shown under a notification when there is one. */
export function SmsStatus({ deliveries, className }: { deliveries: NotificationItem["deliveries"]; className?: string }) {
  const sms = deliveries.find((d) => d.channel === "SMS");
  if (!sms) return null;
  const status = sms.status as NotificationDeliveryStatus;
  const bad = status === "FAILED";
  const Icon = status === "SENT" ? CheckCheck : bad ? AlertTriangle : MessageSquare;
  const text =
    status === "SENT"
      ? "Also sent by SMS"
      : status === "FAILED"
        ? `SMS failed: ${sms.lastError ?? "unknown error"}`
        : status === "SKIPPED"
          ? `SMS not sent: ${sms.lastError ?? ""}`
          : sms.attempts > 0
            ? `SMS retrying (attempt ${sms.attempts + 1})`
            : "SMS on its way";
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", bad ? "font-medium text-danger" : "text-ink-muted", className)} title={NOTIFICATION_DELIVERY_STATUS_LABELS[status]}>
      <Icon className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{text}</span>
    </span>
  );
}
