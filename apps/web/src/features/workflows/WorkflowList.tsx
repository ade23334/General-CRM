import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Workflow } from "lucide-react";
import { WORKFLOW_STATUS_LABELS, WORKFLOW_STATUSES, type WorkflowStatusCode } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, Pagination, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { WorkflowStatusBadge } from "./shared";

export default function WorkflowList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<WorkflowStatusCode | "">("");
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const list = useQuery({ ...trpc.workflows.list.queryOptions({ search: q || undefined, status: status || undefined, page, pageSize: 25 }), placeholderData: keepPreviousData });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-80">
          <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search workflows…" />
        </div>
        <Select aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value as WorkflowStatusCode | ""), setPage(1))} className="w-52">
          <option value="">All statuses</option>
          {WORKFLOW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {WORKFLOW_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        {!!list.data?.pendingApproval && (
          <button onClick={() => setStatus("PENDING_APPROVAL")} className="rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800 hover:bg-amber-100">
            {list.data.pendingApproval} awaiting approval
          </button>
        )}
      </div>
      <ErrorNotice error={list.error} className="mb-4" />
      <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {list.isPending ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState
            icon={<Workflow className="size-6" />}
            title={q || status ? "No matching workflows" : "No workflows yet"}
            description="A workflow does something automatically when an event happens, e.g. “when a lead over K50,000 is created, give the branch manager a task”."
            action={
              can("workflows.manage") && !q && !status ? (
                <Button onClick={() => navigate("/workflows/new")}>
                  <Plus className="size-4" aria-hidden /> New workflow
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table head={["Workflow", "When", "Status", "Last 7 days", "Last run"]} minWidth={900}>
              {list.data.items.map((w) => (
                <tr key={w.familyId} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(`/workflows/${w.live?.id ?? w.latest.id}`)}>
                  <td className="max-w-80">
                    <Link to={`/workflows/${w.live?.id ?? w.latest.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-link hover:text-navy">
                      {w.name}
                    </Link>
                    <p className="text-[13px] text-ink-muted">Version {w.live?.version ?? w.latest.version}</p>
                  </td>
                  <td className="text-ink-muted">{w.triggerLabel}</td>
                  <td>
                    <div className="flex flex-col items-start gap-1">
                      <WorkflowStatusBadge status={w.live?.status ?? w.latest.status} />
                      {w.live && w.latest.id !== w.live.id && (
                        <Link to={`/workflows/${w.latest.id}`} onClick={(e) => e.stopPropagation()} className="text-xs text-link hover:underline">
                          v{w.latest.version}: {WORKFLOW_STATUS_LABELS[w.latest.status as WorkflowStatusCode].toLowerCase()}
                        </Link>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-sm">
                    <span className="text-positive">{w.runs7d.succeeded} done</span>
                    <span className="text-ink-muted"> · {w.runs7d.skipped} skipped</span>
                    {w.runs7d.failed > 0 && <span className="font-medium text-danger"> · {w.runs7d.failed} failed</span>}
                  </td>
                  <td className="whitespace-nowrap text-ink-muted">{w.lastRunAt ? formatDateTime(w.lastRunAt) : "Never"}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}
