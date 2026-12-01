import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { LifeBuoy, Plus, Settings2 } from "lucide-react";
import { TICKET_PRIORITIES, type TicketPriority } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, PageHeader, Pagination, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TicketFormModal from "./TicketFormModal";
import { DueText, PRIORITY_LABELS, PriorityBadge, StatusBadge } from "./shared";

const VIEWS = [
  { key: "open", label: "Open", count: "open" },
  { key: "mine", label: "Assigned to me", count: "mine" },
  { key: "unassigned", label: "Unassigned", count: "unassigned" },
  { key: "overdue", label: "Overdue", count: "overdue" },
  { key: "escalated", label: "Escalated", count: "escalated" },
  { key: "closed", label: "Resolved & closed" },
  { key: "all", label: "All" },
] as const;
type View = (typeof VIEWS)[number]["key"];

export default function TicketList() {
  const trpc = useTRPC();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find((v) => v.key === params.get("view"))?.key ?? "open") as View;
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState<TicketPriority | "">("");
  const [category, setCategory] = useState("");
  const [branchId, setBranchId] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const q = useDebounced(search);

  const options = useQuery(trpc.support.options.queryOptions());
  const branches = useQuery(trpc.branches.options.queryOptions());
  const counts = useQuery(trpc.support.counts.queryOptions());
  const list = useQuery({
    ...trpc.support.list.queryOptions({ view, search: q || undefined, priority: priority || undefined, category: category || undefined, branchId: branchId || undefined, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
  });
  const setView = (v: View) => (setPage(1), setParams(v === "open" ? {} : { view: v }, { replace: true }));

  return (
    <div>
      <PageHeader
        title="Support"
        description="Customer queries, requests and complaints, with deadlines and escalation."
        actions={
          <>
            {can("settings.manage") && (
              <Link to="/settings/support" className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-ink-muted hover:bg-surface hover:text-ink">
                <Settings2 className="size-4" aria-hidden /> Deadlines & categories
              </Link>
            )}
            {can("support.manage") && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden /> New ticket
              </Button>
            )}
          </>
        }
      />

      <nav className="mb-4 flex gap-5 overflow-x-auto border-b border-line text-[15px]" aria-label="Ticket views">
        {VIEWS.map((v) => {
          const n = "count" in v ? counts.data?.[v.count] : undefined;
          return (
            <button
              key={v.key}
              type="button"
              onClick={() => setView(v.key)}
              className={cn(
                "-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 transition-colors",
                view === v.key ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
              )}
            >
              {v.label}
              {n != null && n > 0 && (
                <span className={cn("rounded-full px-1.5 text-xs font-semibold", v.key === "overdue" || v.key === "escalated" ? "bg-red-50 text-danger" : "bg-surface text-ink-muted")}>{n}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-80">
          <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search tickets or customers…" />
        </div>
        <Select aria-label="Priority" value={priority} onChange={(e) => (setPriority(e.target.value as TicketPriority | ""), setPage(1))} className="w-40">
          <option value="">All priorities</option>
          {TICKET_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABELS[p]}
            </option>
          ))}
        </Select>
        <Select aria-label="Category" value={category} onChange={(e) => (setCategory(e.target.value), setPage(1))} className="w-56">
          <option value="">All categories</option>
          {options.data?.categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        {(branches.data?.length ?? 0) > 1 && (
          <Select aria-label="Branch" value={branchId} onChange={(e) => (setBranchId(e.target.value), setPage(1))} className="w-48">
            <option value="">All branches</option>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      <ErrorNotice error={list.error} className="mb-4" />
      <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {list.isPending ? (
          <Spinner />
        ) : list.data?.items.length === 0 ? (
          <EmptyState
            icon={<LifeBuoy className="size-6" />}
            title={view === "open" ? "No open tickets" : "No tickets here"}
            description={view === "open" ? "When a customer has a query or complaint, log it here so it gets an owner and a deadline." : "Try another view or clear the filters."}
            action={
              can("support.manage") && view === "open" ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="size-4" aria-hidden /> New ticket
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table head={["Ticket", "Customer", "Category", "Priority", "Status", "Assigned to", "Deadline", "Logged"]} minWidth={1080}>
              {list.data?.items.map((t) => (
                <tr key={t.id} className={cn("hover:bg-surface/60", t.overdue && "bg-red-50/40")}>
                  <td className="max-w-80">
                    <Link to={`/support/${t.id}`} className="font-medium text-link hover:text-navy">
                      {t.subject}
                    </Link>
                    <p className="font-mono text-xs text-ink-muted">{t.reference}</p>
                  </td>
                  <td>
                    {t.customer ? (
                      <>
                        <p className="text-ink">{t.customer.name}</p>
                        <p className="text-[13px] text-ink-muted">{t.branch?.name}</p>
                      </>
                    ) : (
                      <span className="text-ink-muted">Not a customer · {t.branch?.name ?? "—"}</span>
                    )}
                  </td>
                  <td className="text-ink-muted">{t.category}</td>
                  <td>
                    <PriorityBadge priority={t.priority} />
                  </td>
                  <td>
                    <StatusBadge status={t.status} />
                  </td>
                  <td className={t.assignedTo ? "text-ink" : "text-ink-muted"}>{t.assignedTo?.name ?? "Unassigned"}</td>
                  <td className="whitespace-nowrap text-sm">
                    <DueText ticket={t} />
                  </td>
                  <td className="whitespace-nowrap text-ink-muted">{formatDate(t.createdAt)}</td>
                </tr>
              ))}
            </Table>
            {list.data && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </div>

      {creating && <TicketFormModal onClose={() => setCreating(false)} />}
    </div>
  );
}
