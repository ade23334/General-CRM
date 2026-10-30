import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, Columns3, List, Plus } from "lucide-react";
import { Button, EmptyState, ErrorNotice, PageHeader, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDate, formatMoney, initials } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { STATUS_OPTIONS, StatusBadge, formatTotals, linkedLabel, stageShade, type OpportunityStatus } from "./shared";

function Board() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const board = useQuery(trpc.opportunities.board.queryOptions());
  const stages = useQuery(trpc.settings.pipelineStages.queryOptions());
  const move = useMutation(
    trpc.opportunities.moveStage.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.opportunities.pathFilter()),
    }),
  );

  if (board.isPending) return <Spinner />;
  if (board.error) return <ErrorNotice error={board.error} />;
  const { columns } = board.data;
  const empty = columns.every((c) => c.count === 0);

  return (
    <div className="space-y-3">
      <ErrorNotice error={move.error} />
      {board.data.truncated && <p className="text-sm text-ink-muted">Showing the first 500 open opportunities. Use the list view to see them all.</p>}
      {empty ? (
        <Panel>
          <EmptyState icon={<Briefcase className="size-8" />} title="No open opportunities" description="Create one from a customer or lead to start building your pipeline." />
        </Panel>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
          <div className="flex gap-4" style={{ minWidth: columns.length * 272 }}>
            {columns.map((col, i) => (
              <section key={col.stage} className="flex w-[272px] shrink-0 flex-col rounded-xl border border-line bg-[#f8fafc]" aria-label={`${col.stage} stage`}>
                <header className="border-b border-line px-4 pb-3 pt-3.5">
                  <div className={cn("mb-2.5 h-1 rounded-full", stageShade(i, columns.length))} aria-hidden />
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-semibold text-ink">{col.stage}</h2>
                    <span className="text-xs text-ink-muted">{col.count}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-medium tabular-nums text-ink-muted">{formatTotals(col.totals)}</p>
                  {!col.inPipeline && <p className="mt-1 text-xs text-[#8a5a0b]">No longer a pipeline stage</p>}
                </header>
                <ul className="flex-1 space-y-2.5 p-3">
                  {col.items.length === 0 && <li className="px-1 py-4 text-center text-xs text-ink-muted">Nothing here</li>}
                  {col.items.map((o) => {
                    const linked = linkedLabel(o);
                    return (
                      <li key={o.id} className="rounded-lg border border-line bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                        <Link to={o.id} className="font-medium text-link hover:text-navy hover:underline">
                          {o.name}
                        </Link>
                        {linked && <p className="mt-0.5 truncate text-xs text-ink-muted">{linked.name}</p>}
                        {o.service && <p className="mt-0.5 truncate text-xs text-ink-muted">{o.service.name}</p>}
                        <div className="mt-2.5 flex items-center justify-between gap-2 text-sm">
                          <span className="font-semibold tabular-nums text-ink">{o.estimatedValue ? formatMoney(o.estimatedValue, o.currency ?? undefined) : "—"}</span>
                          {o.owner && (
                            <span className="grid size-7 place-items-center rounded-full bg-brand-tint text-[11px] font-semibold text-navy" title={o.owner.name}>
                              {initials(o.owner.name)}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-ink-muted">Close {formatDate(o.expectedCloseAt)}</p>
                        {can("opportunities.manage") && (
                          <label className="mt-2.5 block">
                            <span className="sr-only">Move {o.name} to stage</span>
                            <select
                              value={o.stage}
                              disabled={move.isPending}
                              onChange={(e) => move.mutate({ id: o.id, stage: e.target.value })}
                              className="h-8 w-full rounded-md border border-line bg-white px-2 text-xs text-ink-muted focus:border-link focus:outline-none"
                            >
                              {!col.inPipeline && <option value={o.stage}>{o.stage}</option>}
                              {stages.data?.map((s) => (
                                <option key={s} value={s}>
                                  {s === o.stage ? `Stage: ${s}` : `Move to ${s}`}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ListView() {
  const trpc = useTRPC();
  const stages = useQuery(trpc.settings.pipelineStages.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const [status, setStatus] = useState<OpportunityStatus | "">("");
  const [ownerId, setOwnerId] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const debounced = useDebounced(search);

  const [listParams, setListParams] = useSearchParams();
  const campaignId = listParams.get("campaignId") ?? "";
  const list = useQuery(
    trpc.opportunities.list.queryOptions({
      page: pageNo,
      pageSize: 25,
      campaignId: campaignId || undefined,
      search: debounced || undefined,
      stage: stage || undefined,
      status: status || undefined,
      ownerId: ownerId || undefined,
    }),
  );
  const resetPage = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPageNo(1);
  };

  const campaignName = campaignId ? list.data?.items.find((o) => o.campaign?.id === campaignId)?.campaign?.name : undefined;
  return (
    <Panel>
      {campaignId && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-tint px-5 py-2.5 text-sm text-navy">
          Showing opportunities credited to campaign{" "}
          <Link to={`/campaigns/${campaignId}`} className="font-semibold underline">
            {campaignName ?? "this campaign"}
          </Link>
          <button
            onClick={() => {
              listParams.delete("campaignId");
              setListParams(listParams, { replace: true });
              setPageNo(1);
            }}
            className="ml-auto text-xs font-medium text-link hover:underline"
          >
            Show all
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-3 border-b border-line px-5 py-4">
        <SearchInput value={search} onChange={resetPage(setSearch)} placeholder="Search name, reference, customer…" />
        <Select value={stage} onChange={(e) => resetPage(setStage)(e.target.value)} className="w-full sm:w-44" aria-label="Stage">
          <option value="">All stages</option>
          {stages.data?.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => resetPage(setStatus)(e.target.value as OpportunityStatus | "")} className="w-full sm:w-36" aria-label="Status">
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
        <Select value={ownerId} onChange={(e) => resetPage(setOwnerId)(e.target.value)} className="w-full sm:w-44" aria-label="Owner">
          <option value="">All owners</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      </div>

      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <ErrorNotice error={list.error} className="m-5" />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-8" />} title="No opportunities match" description="Try a different search or clear the filters." />
      ) : (
        <>
          <Table head={["Opportunity", "Customer / lead", "Stage", "Status", "Value", "Owner", "Close date"]} minWidth={880}>
            {list.data.items.map((o) => {
              const linked = linkedLabel(o);
              return (
                <tr key={o.id} className="hover:bg-surface/60">
                  <td>
                    <Link to={o.id} className="font-medium text-link hover:text-navy hover:underline">
                      {o.name}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {o.reference}
                      {o.service ? ` · ${o.service.name}` : ""}
                    </p>
                  </td>
                  <td>
                    {linked ? (
                      <Link to={linked.href} className="text-ink hover:text-link hover:underline">
                        {linked.name}
                        <span className="ml-1.5 text-xs text-ink-muted">{linked.kind}</span>
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="text-ink">{o.stage}</td>
                  <td>
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="tabular-nums text-ink">{o.estimatedValue ? formatMoney(o.estimatedValue, o.currency ?? undefined) : "—"}</td>
                  <td className="text-ink-muted">{o.owner?.name ?? "Unassigned"}</td>
                  <td className="text-ink-muted">{formatDate(o.expectedCloseAt)}</td>
                </tr>
              );
            })}
          </Table>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPageNo} />
        </>
      )}
    </Panel>
  );
}

export default function OpportunitiesPage() {
  const can = useCan();
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // A campaign filter only makes sense in the list view.
  const view = params.get("view") === "list" || params.get("campaignId") ? "list" : "board";
  const summary = useQuery(trpc.opportunities.pipelineSummary.queryOptions());

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        title="Opportunities"
        description={
          summary.data
            ? `${formatTotals(summary.data.openValue)} across ${summary.data.openCount} open opportunities · weighted forecast ${formatTotals(summary.data.weightedForecast)}`
            : "Your sales pipeline"
        }
        actions={
          <>
            <div className="inline-flex rounded-lg border border-line bg-white p-0.5 shadow-sm" role="tablist" aria-label="View">
              {(
                [
                  ["board", "Board", Columns3],
                  ["list", "List", List],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={view === key}
                  onClick={() => setParams(key === "board" ? {} : { view: key }, { replace: true })}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm",
                    view === key ? "bg-brand-tint font-medium text-navy" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <Icon className="size-4" aria-hidden /> {label}
                </button>
              ))}
            </div>
            {can("opportunities.manage") && (
              <Button onClick={() => navigate("new")}>
                <Plus className="size-4" aria-hidden /> New opportunity
              </Button>
            )}
          </>
        }
      />
      {view === "board" ? <Board /> : <ListView />}
    </div>
  );
}
