import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, BellOff, Settings2 } from "lucide-react";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { SmsStatus, timeAgo, useMarkAllRead, useMarkRead, type NotificationItem } from "./shared";

const bellClass = "relative grid size-9 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-ink";

/** Header bell: unread count and the latest notifications. */
export default function NotificationBell() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const count = useQuery({ ...trpc.notifications.unreadCount.queryOptions(), refetchInterval: 30_000, refetchIntervalInBackground: false });
  const latest = useQuery({ ...trpc.notifications.list.queryOptions({ view: "all", page: 1, pageSize: 8 }), enabled: open });
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const unread = count.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const openItem = (n: NotificationItem) => {
    if (!n.readAt) markRead.mutate({ ids: [n.id] });
    setOpen(false);
    if (n.actionUrl) navigate(n.actionUrl);
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className={bellClass}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-brand-red px-1 text-[10px] font-bold leading-[18px] text-white ring-2 ring-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <p className="text-sm font-semibold text-ink">Notifications</p>
            <div className="flex items-center gap-3">
              {unread > 0 && (
                <button onClick={() => markAll.mutate()} disabled={markAll.isPending} className="text-xs font-medium text-link hover:underline">
                  Mark all as read
                </button>
              )}
              <Link to="/notifications/preferences" onClick={() => setOpen(false)} className="text-ink-muted hover:text-ink" aria-label="Notification settings" title="Notification settings">
                <Settings2 className="size-4" />
              </Link>
            </div>
          </div>
          {latest.isPending ? (
            <p className="px-4 py-6 text-center text-sm text-ink-muted">Loading…</p>
          ) : !latest.data?.items.length ? (
            <div className="flex flex-col items-center px-4 py-8 text-center text-sm text-ink-muted">
              <BellOff className="mb-2 size-6" aria-hidden /> You're all caught up
            </div>
          ) : (
            <ul className="max-h-[min(26rem,60vh)] divide-y divide-line overflow-y-auto">
              {latest.data.items.map((n) => (
                <li key={n.id}>
                  <button onClick={() => openItem(n)} className={cn("flex w-full gap-3 px-4 py-3 text-left hover:bg-surface", !n.readAt && "bg-brand-tint/40")}>
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-navy")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-sm text-ink", !n.readAt && "font-semibold")}>{n.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-[13px] text-ink-muted">{n.body}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                        {timeAgo(n.createdAt)}
                        <SmsStatus deliveries={n.deliveries} />
                      </span>
                    </span>
                    {!n.readAt && <span className="sr-only">Unread</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-sm font-medium text-link hover:bg-surface">
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
