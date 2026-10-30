import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cable, Link2 } from "lucide-react";
import { LMS_EVENT_STATUSES, LMS_SYNC_STATUSES } from "@mfcrm/contracts";
import {
  Badge,
  Button,
  DetailList,
  EmptyState,
  ErrorNotice,
  Modal,
  PageHeader,
  Pagination,
  Panel,
  SearchInput,
  Select,
  Spinner,
  Table,
} from "@/components/ui";
import { formatDateTime, humanize } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { eventStatusTone, syncStatusTone } from "./status";

type Tab = "events" | "links";

// /integrations: LMS webhook events and CRM↔LMS customer links.
export default function LmsModule() {
  const [tab, setTab] = useState<Tab>("events");

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="LMS integration"
        description="Loan data received from the Loan Management System. The LMS is the source of truth; the CRM stores read-only snapshots."
      />

      <div role="tablist" className="mb-4 flex gap-6 border-b border-line text-[15px]">
        {(
          [
            ["events", "Events"],
            ["links", "Customer links"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "-mb-px border-b-2 pb-2.5 transition-colors",
              tab === id ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "events" ? <EventsTab /> : <LinksTab />}
    </div>
  );
}

function EventsTab() {
  const trpc = useTRPC();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<(typeof LMS_EVENT_STATUSES)[number] | "">("");
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const [selected, setSelected] = useState<string | null>(null);

  const events = useQuery({
    ...trpc.lms.events.queryOptions({ page, pageSize: 25, status: status || undefined, search: debounced || undefined }),
    placeholderData: keepPreviousData,
  });

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search idempotency key or event ID"
        />
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
          className="w-full sm:w-48"
        >
          <option value="">All statuses</option>
          {LMS_EVENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      </div>

      {events.isPending ? (
        <Spinner />
      ) : events.isError ? (
        <ErrorNotice error={events.error} className="m-5" />
      ) : events.data.items.length === 0 ? (
        <EmptyState icon={<Cable className="size-6" />} title="No events" description="Events appear here when the LMS sends loan updates." />
      ) : (
        <>
          <Table head={["Received", "Type", "Status", "Attempts", "Last error"]} minWidth={760}>
            {events.data.items.map((e) => (
              <tr key={e.id} onClick={() => setSelected(e.id)} className="cursor-pointer hover:bg-surface/60">
                <td className="whitespace-nowrap text-ink-muted">{formatDateTime(e.receivedAt)}</td>
                <td>
                  <button className="font-medium text-link hover:underline" onClick={() => setSelected(e.id)}>
                    {e.eventType}
                  </button>
                </td>
                <td>
                  <Badge tone={eventStatusTone(e.status)}>{humanize(e.status)}</Badge>
                </td>
                <td className="tabular-nums">{e.attempts}</td>
                <td className="max-w-80 truncate text-ink-muted" title={e.lastError ?? undefined}>
                  {e.lastError ?? "—"}
                </td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={25} total={events.data.total} onPage={setPage} />
        </>
      )}

      <EventModal id={selected} onClose={() => setSelected(null)} />
    </Panel>
  );
}

function EventModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const event = useQuery({ ...trpc.lms.event.queryOptions({ id: id ?? "" }), enabled: !!id });
  const retry = useMutation(
    trpc.lms.retryEvent.mutationOptions({ onSuccess: () => queryClient.invalidateQueries(trpc.lms.pathFilter()) }),
  );
  const e = event.data;
  const canRetry = e && (e.status === "FAILED" || e.status === "DEAD_LETTER");

  return (
    <Modal
      open={!!id}
      onClose={() => {
        retry.reset();
        onClose();
      }}
      title="LMS event"
      size="lg"
      footer={
        canRetry ? (
          <Button loading={retry.isPending} onClick={() => retry.mutate({ id: e.id })}>
            Retry processing
          </Button>
        ) : undefined
      }
    >
      {event.isPending ? (
        <Spinner />
      ) : event.isError ? (
        <ErrorNotice error={event.error} />
      ) : (
        <div className="space-y-4">
          <ErrorNotice error={retry.error} />
          {retry.data && (
            <p className={cn("text-sm", retry.data.status === "PROCESSED" ? "text-positive" : "text-danger")}>
              Retry finished: {humanize(retry.data.status)}
              {retry.data.lastError ? ` — ${retry.data.lastError}` : ""}
            </p>
          )}
          <DetailList
            items={[
              { label: "Type", value: e!.eventType },
              { label: "Status", value: <Badge tone={eventStatusTone(e!.status)}>{humanize(e!.status)}</Badge> },
              { label: "Received", value: formatDateTime(e!.receivedAt) },
              { label: "Processed", value: formatDateTime(e!.processedAt) },
              { label: "Attempts", value: e!.attempts },
              { label: "LMS event ID", value: e!.externalEventId },
              { label: "Idempotency key", value: <span className="break-all">{e!.idempotencyKey}</span> },
              { label: "Last error", value: e!.lastError },
            ]}
          />
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Payload</p>
            <pre className="max-h-80 overflow-auto rounded-lg bg-surface p-3 text-xs text-ink">{JSON.stringify(e!.payload, null, 2)}</pre>
          </div>
        </div>
      )}
    </Modal>
  );
}

function LinksTab() {
  const trpc = useTRPC();
  const [page, setPage] = useState(1);
  const [syncStatus, setSyncStatus] = useState<(typeof LMS_SYNC_STATUSES)[number] | "">("");
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);

  const links = useQuery({
    ...trpc.lms.links.queryOptions({ page, pageSize: 25, syncStatus: syncStatus || undefined, search: debounced || undefined }),
    placeholderData: keepPreviousData,
  });

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search customer or LMS ID"
        />
        <Select
          aria-label="Sync status"
          value={syncStatus}
          onChange={(e) => {
            setSyncStatus(e.target.value as typeof syncStatus);
            setPage(1);
          }}
          className="w-full sm:w-48"
        >
          <option value="">All sync statuses</option>
          {LMS_SYNC_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      </div>

      {links.isPending ? (
        <Spinner />
      ) : links.isError ? (
        <ErrorNotice error={links.error} className="m-5" />
      ) : links.data.items.length === 0 ? (
        <EmptyState
          icon={<Link2 className="size-6" />}
          title="No linked customers"
          description="Link a customer to their LMS record from the customer's page."
        />
      ) : (
        <>
          <Table head={["Customer", "LMS customer ID", "Sync status", "Last synced", "Last error"]} minWidth={760}>
            {links.data.items.map((l) => (
              <tr key={l.id}>
                <td>
                  <Link to={`/customers/${l.customer.id}`} className="font-medium text-link hover:underline">
                    {l.customer.name}
                  </Link>
                  <p className="text-xs text-ink-muted">{l.customer.reference}</p>
                </td>
                <td className="font-mono text-[13px]">{l.externalCustomerId}</td>
                <td>
                  <Badge tone={syncStatusTone(l.syncStatus)}>{humanize(l.syncStatus)}</Badge>
                </td>
                <td className="whitespace-nowrap text-ink-muted">{formatDateTime(l.lastSyncedAt)}</td>
                <td className="max-w-72 truncate text-ink-muted" title={l.lastError ?? undefined}>
                  {l.lastError ?? "—"}
                </td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={25} total={links.data.total} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
