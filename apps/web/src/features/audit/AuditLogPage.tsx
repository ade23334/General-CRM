import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import {
  Badge,
  Button,
  DetailList,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Panel,
  Select,
  Spinner,
  Table,
  type BadgeTone,
} from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";

type Severity = "INFO" | "WARNING" | "HIGH" | "CRITICAL";
const SEVERITIES: Severity[] = ["INFO", "WARNING", "HIGH", "CRITICAL"];
const severityTone: Record<Severity, BadgeTone> = { INFO: "neutral", WARNING: "amber", HIGH: "red", CRITICAL: "red" };

function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={severityTone[severity]}>{severity.charAt(0) + severity.slice(1).toLowerCase()}</Badge>;
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  if (value == null) return null;
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</p>
      <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-[#f8fafc] p-3 text-xs leading-relaxed text-ink">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function EventDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const trpc = useTRPC();
  const event = useQuery({ ...trpc.audit.get.queryOptions({ id: id ?? "" }), enabled: Boolean(id) });

  return (
    <Modal open={Boolean(id)} onClose={onClose} title="Audit event" size="lg">
      {event.isPending ? (
        <Spinner />
      ) : event.error ? (
        <ErrorNotice error={event.error} />
      ) : (
        <div className="space-y-5">
          <DetailList
            items={[
              { label: "Action", value: <code className="text-[13px]">{event.data.action}</code> },
              { label: "Severity", value: <SeverityBadge severity={event.data.severity} /> },
              { label: "When", value: formatDateTime(event.data.occurredAt) },
              { label: "Actor", value: event.data.actor ? `${event.data.actor.name} (${event.data.actor.email})` : "System" },
              { label: "Entity", value: `${event.data.entityType}${event.data.entityId ? ` · ${event.data.entityId}` : ""}` },
              { label: "IP address", value: event.data.ipAddress },
              { label: "Request ID", value: event.data.requestId && <code className="break-all text-[13px]">{event.data.requestId}</code> },
              { label: "User agent", value: event.data.userAgent && <span className="break-all text-xs">{event.data.userAgent}</span> },
            ]}
          />
          <JsonBlock label="Before" value={event.data.before} />
          <JsonBlock label="After" value={event.data.after} />
          <JsonBlock label="Metadata" value={event.data.metadata} />
        </div>
      )}
    </Modal>
  );
}

const emptyFilters = { action: "", entityType: "", entityId: "", actorUserId: "", severity: "" as Severity | "", from: "", to: "" };

export default function AuditLogPage() {
  const trpc = useTRPC();
  const [filters, setFilters] = useState(emptyFilters);
  const [pageNo, setPageNo] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const debouncedEntityId = useDebounced(filters.entityId);
  const options = useQuery(trpc.audit.filterOptions.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());

  const list = useQuery(
    trpc.audit.list.queryOptions({
      page: pageNo,
      pageSize: 50,
      action: filters.action || undefined,
      entityType: filters.entityType || undefined,
      entityId: debouncedEntityId.trim() || undefined,
      actorUserId: filters.actorUserId || undefined,
      severity: filters.severity || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
    }),
  );

  const set = (key: keyof typeof emptyFilters) => (e: { target: { value: string } }) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPageNo(1);
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(emptyFilters);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader title="Audit log" description="Every sensitive action in the CRM. Entries can't be edited or deleted." />

      <Panel>
        <div className="grid gap-3 border-b border-line px-5 py-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <Field label="Action" htmlFor="f-action">
            <Select id="f-action" value={filters.action} onChange={set("action")}>
              <option value="">All actions</option>
              {options.data?.actions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Entity type" htmlFor="f-entity">
            <Select id="f-entity" value={filters.entityType} onChange={set("entityType")}>
              <option value="">All entities</option>
              {options.data?.entityTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Entity ID" htmlFor="f-entity-id">
            <Input id="f-entity-id" value={filters.entityId} onChange={set("entityId")} placeholder="Record ID" />
          </Field>
          <Field label="Actor" htmlFor="f-actor">
            <Select id="f-actor" value={filters.actorUserId} onChange={set("actorUserId")}>
              <option value="">Anyone</option>
              {users.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity" htmlFor="f-severity">
            <Select id="f-severity" value={filters.severity} onChange={set("severity")}>
              <option value="">Any severity</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="From" htmlFor="f-from">
            <Input id="f-from" type="date" value={filters.from} onChange={set("from")} max={filters.to || undefined} />
          </Field>
          <Field label="To" htmlFor="f-to">
            <Input id="f-to" type="date" value={filters.to} onChange={set("to")} min={filters.from || undefined} />
          </Field>
        </div>
        {filtered && (
          <div className="flex justify-end border-b border-line px-5 py-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilters(emptyFilters);
                setPageNo(1);
              }}
            >
              Clear filters
            </Button>
          </div>
        )}

        {list.isPending ? (
          <Spinner />
        ) : list.error ? (
          <ErrorNotice error={list.error} className="m-5" />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon={<ScrollText className="size-8" />} title="No audit events" description={filtered ? "Nothing matches these filters." : "Events appear here as people use the CRM."} />
        ) : (
          <>
            <Table head={["Time", "Actor", "Action", "Entity", "Severity", "IP address"]} minWidth={860}>
              {list.data.items.map((e) => (
                <tr
                  key={e.id}
                  className="cursor-pointer hover:bg-surface/60"
                  onClick={() => setSelected(e.id)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      setSelected(e.id);
                    }
                  }}
                  tabIndex={0}
                  aria-label={`View ${e.action} event`}
                >
                  <td className="whitespace-nowrap text-ink-muted">{formatDateTime(e.occurredAt)}</td>
                  <td className="text-ink">{e.actor?.name ?? "System"}</td>
                  <td>
                    <code className="text-[13px] text-navy">{e.action}</code>
                  </td>
                  <td className="text-ink-muted">
                    {e.entityType}
                    {e.entityId && <span className="ml-1.5 text-xs">{e.entityId.slice(0, 8)}…</span>}
                  </td>
                  <td>
                    <SeverityBadge severity={e.severity} />
                  </td>
                  <td className="text-ink-muted">{e.ipAddress ?? "—"}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPageNo} />
          </>
        )}
      </Panel>

      <EventDetail id={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
