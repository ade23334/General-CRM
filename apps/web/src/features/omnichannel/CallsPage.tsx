import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PhoneCall, PhoneOff } from "lucide-react";
import { Button, EmptyState, ErrorNotice, Input, Pagination, Panel, Select, Spinner, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import LogActivityModal from "@/features/tasks/activities/LogActivityModal";

/** Call log: CALL activities (logged from any page), filterable by officer and date. */
export default function CallsPage() {
  const trpc = useTRPC();
  const can = useCan();
  const [page, setPage] = useState(1);
  const [createdById, setCreatedById] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [logging, setLogging] = useState(false);
  const users = useQuery(trpc.users.options.queryOptions());
  const calls = useQuery({
    ...trpc.tasks.activities.list.queryOptions({ page, pageSize: 25, type: "CALL", createdById: createdById || undefined, from: from || undefined, to: to || undefined }),
    placeholderData: keepPreviousData,
    enabled: can("tasks.read"),
  });

  if (!can("tasks.read")) {
    return <EmptyState icon={<PhoneOff className="size-8" />} title="Call log unavailable" description="Viewing logged calls needs the 'View tasks' permission." />;
  }

  return (
    <Panel>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-4">
        <Select aria-label="Officer" value={createdById} onChange={(e) => (setCreatedById(e.target.value), setPage(1))} className="w-auto min-w-44">
          <option value="">All officers</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
        <label className="text-xs text-ink-muted">
          From
          <Input type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPage(1))} className="mt-1 h-9 w-40" />
        </label>
        <label className="text-xs text-ink-muted">
          To
          <Input type="date" value={to} onChange={(e) => (setTo(e.target.value), setPage(1))} className="mt-1 h-9 w-40" />
        </label>
        {can("tasks.manage") && (
          <Button className="ml-auto" onClick={() => setLogging(true)}>
            <PhoneCall className="size-4" aria-hidden /> Log call
          </Button>
        )}
      </div>
      {calls.isPending ? (
        <Spinner />
      ) : calls.isError ? (
        <ErrorNotice error={calls.error} className="m-5" />
      ) : calls.data.items.length === 0 ? (
        <EmptyState icon={<PhoneCall className="size-8" />} title="No calls logged" description="Call a customer from their page or a conversation, then log the outcome." />
      ) : (
        <>
          <Table head={["When", "Contact", "Subject & outcome", "Officer", "Duration"]}>
            {calls.data.items.map((c) => {
              const contact = c.customer ? { path: `/customers/${c.customer.id}`, name: c.customer.name } : c.lead ? { path: `/leads/${c.lead.id}`, name: c.lead.name } : null;
              return (
                <tr key={c.id} className="align-top">
                  <td className="whitespace-nowrap text-ink-muted">{formatDateTime(c.occurredAt)}</td>
                  <td>
                    {contact ? (
                      <Link to={contact.path} className="font-medium text-link hover:underline">
                        {contact.name}
                      </Link>
                    ) : (
                      <span className="text-ink-muted">—</span>
                    )}
                  </td>
                  <td>
                    <p className="text-ink">{c.subject}</p>
                    {c.outcome && <p className="text-xs text-ink-muted">{c.outcome}</p>}
                  </td>
                  <td className="text-ink-muted">{c.createdBy.name}</td>
                  <td className="text-ink-muted">{c.durationMinutes ? `${c.durationMinutes} min` : "—"}</td>
                </tr>
              );
            })}
          </Table>
          <Pagination page={calls.data.page} pageSize={calls.data.pageSize} total={calls.data.total} onPage={setPage} />
        </>
      )}
      {logging && <LogActivityModal defaults={{ type: "CALL" }} onClose={() => setLogging(false)} onLogged={() => calls.refetch()} />}
    </Panel>
  );
}
