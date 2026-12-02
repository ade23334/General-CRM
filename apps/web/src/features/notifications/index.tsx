import { Fragment, useEffect, useMemo, useState } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { BellOff, Check, CheckCheck, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { NOTIFICATION_DELIVERY_STATUS_LABELS, type NotificationDeliveryStatus } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, PageHeader, Pagination, Panel, PanelHeader, Spinner, Table, type BadgeTone } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import MyPhonePanel from "./MyPhonePanel";
import { SmsStatus, timeAgo, useInvalidateNotifications, useMarkAllRead, useMarkRead } from "./shared";

export default function NotificationsModule() {
  const can = useCan();
  const tabs = [
    { to: "/notifications", label: "Notifications", end: true },
    { to: "/notifications/preferences", label: "Preferences" },
    ...(can("notifications.manage") ? [{ to: "/notifications/deliveries", label: "Delivery status" }] : []),
  ];
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader title="Notifications" description="What needs your attention, and how you want to hear about it." />
      <nav className="mb-5 flex gap-6 overflow-x-auto border-b border-line text-[15px]" aria-label="Notification sections">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) => cn("-mb-px whitespace-nowrap border-b-2 pb-2.5", isActive ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink")}
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Inbox />} />
        <Route path="preferences" element={<Preferences />} />
        <Route path="deliveries" element={can("notifications.manage") ? <Deliveries /> : <Navigate to="/notifications" replace />} />
        <Route path="*" element={<Navigate to="/notifications" replace />} />
      </Routes>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Inbox() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [view, setView] = useState<"all" | "unread">("all");
  const [page, setPage] = useState(1);
  const list = useQuery({ ...trpc.notifications.list.queryOptions({ view, page, pageSize: 25 }), placeholderData: keepPreviousData });
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const unread = list.data?.unread ?? 0;

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="Show">
          {(["all", "unread"] as const).map((v) => (
            <button
              key={v}
              onClick={() => (setView(v), setPage(1))}
              aria-pressed={view === v}
              className={cn("rounded-md px-3 py-1 text-sm", view === v ? "bg-brand-tint font-medium text-navy" : "text-ink-muted hover:text-ink")}
            >
              {v === "all" ? "All" : `Unread${unread ? ` (${unread})` : ""}`}
            </button>
          ))}
        </div>
        {unread > 0 && (
          <Button variant="secondary" size="sm" onClick={() => markAll.mutate()} loading={markAll.isPending}>
            <CheckCheck className="size-4" aria-hidden /> Mark all as read
          </Button>
        )}
      </div>
      <ErrorNotice error={list.error ?? markRead.error} className="mx-5 mt-4" />
      {list.isPending ? (
        <Spinner />
      ) : !list.data?.items.length ? (
        <EmptyState icon={<BellOff className="size-6" />} title={view === "unread" ? "No unread notifications" : "No notifications yet"} description="Assignments, escalations, reminders and document checks will show up here." />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {list.data.items.map((n) => (
              <li key={n.id} className={cn("flex gap-3 px-5 py-4", !n.readAt && "bg-brand-tint/30")}>
                <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-navy")} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    {n.actionUrl ? (
                      <button
                        onClick={() => {
                          if (!n.readAt) markRead.mutate({ ids: [n.id] });
                          navigate(n.actionUrl!);
                        }}
                        className={cn("text-left text-[15px] text-link hover:underline", !n.readAt && "font-semibold")}
                      >
                        {n.title}
                      </button>
                    ) : (
                      <p className={cn("text-[15px] text-ink", !n.readAt && "font-semibold")}>{n.title}</p>
                    )}
                    <time className="shrink-0 text-xs text-ink-muted" dateTime={new Date(n.createdAt).toISOString()} title={formatDateTime(n.createdAt)}>
                      {timeAgo(n.createdAt)}
                    </time>
                  </div>
                  <p className="mt-0.5 text-sm text-ink-muted">{n.body}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="text-xs text-ink-muted">{n.typeLabel}</span>
                    <SmsStatus deliveries={n.deliveries} />
                    {!n.readAt && (
                      <button onClick={() => markRead.mutate({ ids: [n.id] })} className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline">
                        <Check className="size-3.5" aria-hidden /> Mark as read
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------

type Choice = { IN_APP: boolean; SMS: boolean };

function Preferences() {
  const trpc = useTRPC();
  const invalidate = useInvalidateNotifications();
  const prefs = useQuery(trpc.notifications.preferences.queryOptions());
  const [form, setForm] = useState<Record<string, Choice> | null>(null);
  const [saved, setSaved] = useState(false);
  const initial = useMemo(() => (prefs.data ? Object.fromEntries(prefs.data.types.map((t) => [t.type, { IN_APP: t.IN_APP, SMS: t.SMS }])) : null), [prefs.data]);
  useEffect(() => {
    if (initial && !form) setForm(initial);
  }, [initial, form]);

  const save = useMutation(
    trpc.notifications.updatePreferences.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        setForm(null);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );

  if (prefs.isError) return <ErrorNotice error={prefs.error} />;
  if (prefs.isPending || !form || !initial) return <Spinner />;

  const changes = prefs.data.types.flatMap((t) =>
    (["IN_APP", "SMS"] as const).filter((ch) => form[t.type]![ch] !== initial[t.type]![ch]).map((ch) => ({ type: t.type, channel: ch, enabled: form[t.type]![ch] })),
  );
  const groups = [...new Set(prefs.data.types.map((t) => t.group))];
  const toggle = (type: string, ch: keyof Choice) => setForm({ ...form, [type]: { ...form[type]!, [ch]: !form[type]![ch] } });

  return (
    <div className="space-y-6">
    <MyPhonePanel />
    <Panel>
      <PanelHeader
        title="How you're notified"
        description={
          prefs.data.phone
            ? `SMS goes to ${prefs.data.phone}. SMS shows only a short title and a link, never customer details.`
            : "Add your mobile number above to receive notifications by SMS."
        }
      />
      <ErrorNotice error={save.error} className="mx-5 mt-4" />
      <Table head={["Notification", "In the CRM", "SMS", "Email"]} minWidth={640}>
        {groups.map((g) => (
          <Fragment key={g}>
            <tr className="bg-surface/60">
              <td colSpan={4} className="!py-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {g}
              </td>
            </tr>
            {prefs.data.types
              .filter((t) => t.group === g)
              .map((t) => (
                <tr key={t.type}>
                  <td className="max-w-md">
                    <p className="font-medium text-ink">{t.label}</p>
                    <p className="text-[13px] text-ink-muted">{t.description}</p>
                  </td>
                  <td>
                    <Toggle label={`${t.label} in the CRM`} checked={form[t.type]!.IN_APP} disabled={t.inAppRequired} onChange={() => toggle(t.type, "IN_APP")} hint={t.inAppRequired ? "Always on" : undefined} />
                  </td>
                  <td>
                    <Toggle label={`${t.label} by SMS`} checked={form[t.type]!.SMS} onChange={() => toggle(t.type, "SMS")} hint={!prefs.data.phone && form[t.type]!.SMS ? "No number" : undefined} />
                  </td>
                  <td>
                    <span className="text-xs text-ink-muted">Not available yet</span>
                  </td>
                </tr>
              ))}
          </Fragment>
        ))}
      </Table>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <Button onClick={() => save.mutate({ preferences: changes })} disabled={changes.length === 0} loading={save.isPending}>
          Save preferences
        </Button>
        {changes.length > 0 && (
          <button onClick={() => setForm(initial)} className="text-sm text-ink-muted hover:text-ink">
            Undo changes
          </button>
        )}
        {saved && (
          <span className="flex items-center gap-1 text-sm text-positive" role="status">
            <Check className="size-4" /> Saved
          </span>
        )}
        <p className="ml-auto text-xs text-ink-muted">Turning both off for a type means you won't be told about it at all.</p>
      </div>
    </Panel>
    </div>
  );
}

function Toggle({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange: () => void; disabled?: boolean; hint?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onChange}
        className={cn("relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60", checked ? "bg-navy" : "bg-line")}
      >
        <span className={cn("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------

const STATUS_TABS = ["FAILED", "SKIPPED", "PENDING", "SENT"] as const;
const tone: Record<NotificationDeliveryStatus, BadgeTone> = { PENDING: "blue", SENDING: "blue", SENT: "green", FAILED: "red", SKIPPED: "amber" };

function Deliveries() {
  const trpc = useTRPC();
  const invalidate = useInvalidateNotifications();
  const [status, setStatus] = useState<(typeof STATUS_TABS)[number]>("FAILED");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const list = useQuery({ ...trpc.notifications.deliveries.queryOptions({ status, page, pageSize: 25 }), placeholderData: keepPreviousData });
  const retry = useMutation(trpc.notifications.retryDelivery.mutationOptions({ onSettled: invalidate }));

  return (
    <Panel>
      <PanelHeader
        title="SMS delivery status"
        description="Every SMS copy of a notification, across the organization. Failed ones were tried 5 times (or the provider refused them outright); the person still has the notification in the CRM."
      />
      <div className="flex flex-wrap gap-2 border-b border-line px-5 py-3">
        {STATUS_TABS.map((s) => {
          const n = list.data?.counts[s] ?? 0;
          return (
            <button
              key={s}
              onClick={() => (setStatus(s), setPage(1))}
              aria-pressed={status === s}
              className={cn("rounded-full border px-3 py-1 text-sm", status === s ? "border-navy bg-brand-tint font-medium text-navy" : "border-line text-ink-muted hover:text-ink")}
            >
              {NOTIFICATION_DELIVERY_STATUS_LABELS[s]} {n > 0 && <span className={cn("ml-1 font-semibold", s === "FAILED" && "text-danger")}>{n}</span>}
            </button>
          );
        })}
      </div>
      <ErrorNotice error={list.error ?? retry.error} className="mx-5 mt-4" />
      {retry.data && (
        <p className={cn("mx-5 mt-4 rounded-lg px-3 py-2 text-sm", retry.data.status === "SENT" ? "bg-green-50 text-green-900" : "bg-amber-50 text-amber-900")} role="status">
          {retry.data.status === "SENT" ? "Sent." : `Still not sent: ${retry.data.lastError ?? NOTIFICATION_DELIVERY_STATUS_LABELS[retry.data.status as NotificationDeliveryStatus]}`}
        </p>
      )}
      {list.isPending ? (
        <Spinner />
      ) : !list.data?.items.length ? (
        <EmptyState title={status === "FAILED" ? "No failed deliveries" : `Nothing ${NOTIFICATION_DELIVERY_STATUS_LABELS[status].toLowerCase()}`} />
      ) : (
        <>
          <Table head={["", "Notification", "To", "Status", "Attempts", "Last change", ""]} minWidth={900}>
            {list.data.items.map((d) => (
              <Fragment key={d.id}>
                <tr>
                  <td className="w-8 !pr-0">
                    <button onClick={() => setExpanded(expanded === d.id ? null : d.id)} aria-label="Show attempts" aria-expanded={expanded === d.id} className="text-ink-muted hover:text-ink">
                      {expanded === d.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                  </td>
                  <td className="max-w-72">
                    <p className="truncate text-ink" title={d.title}>
                      {d.title}
                    </p>
                    <p className="text-[13px] text-ink-muted">{d.typeLabel}</p>
                  </td>
                  <td>
                    <p className="text-ink">{d.recipient.name}</p>
                    <p className="font-mono text-xs text-ink-muted">{d.destination ?? "—"}</p>
                  </td>
                  <td className="max-w-64">
                    <Badge tone={tone[d.status as NotificationDeliveryStatus]}>{NOTIFICATION_DELIVERY_STATUS_LABELS[d.status as NotificationDeliveryStatus]}</Badge>
                    {d.lastError && d.status !== "SENT" && <p className="mt-1 text-[13px] text-ink-muted">{d.lastError}</p>}
                  </td>
                  <td>{d.attempts}</td>
                  <td className="whitespace-nowrap text-ink-muted">{formatDateTime(d.updatedAt)}</td>
                  <td>
                    {(d.status === "FAILED" || d.status === "SKIPPED") && (
                      <Button variant="secondary" size="sm" onClick={() => retry.mutate({ deliveryId: d.id })} loading={retry.isPending && retry.variables?.deliveryId === d.id}>
                        <RefreshCw className="size-4" aria-hidden /> Retry
                      </Button>
                    )}
                  </td>
                </tr>
                {expanded === d.id && (
                  <tr className="bg-surface/50">
                    <td />
                    <td colSpan={6}>
                      {d.attemptLog.length === 0 ? (
                        <p className="text-sm text-ink-muted">No attempts yet.</p>
                      ) : (
                        <ol className="space-y-1 text-sm">
                          {d.attemptLog.map((a) => (
                            <li key={a.attemptNumber} className="flex flex-wrap gap-x-3">
                              <span className="w-20 text-ink-muted">Attempt {a.attemptNumber}</span>
                              <span className="w-20 font-medium text-ink">{a.outcome}</span>
                              <span className="text-ink-muted">{formatDateTime(a.finishedAt)}</span>
                              {a.error && <span className="text-ink-muted">· {a.error}</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
