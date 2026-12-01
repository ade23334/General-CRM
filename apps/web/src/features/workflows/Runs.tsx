import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, MinusCircle, RefreshCw, XCircle } from "lucide-react";
import { WORKFLOW_ACTIONS, WORKFLOW_RUN_STATUS_LABELS, WORKFLOW_RUN_STATUSES, type WorkflowRunStatusCode } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Pagination, Panel, PanelHeader, Spinner, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { describeAction, describeCondition, RunStatusBadge, triggerLabel, useInvalidateWorkflows } from "./shared";

/** All runs, newest first, filterable by status and workflow. */
export function RunList() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const workflowId = params.get("workflow") ?? undefined;
  const [status, setStatus] = useState<WorkflowRunStatusCode | undefined>(params.get("status") === "FAILED" ? "FAILED" : undefined);
  const [page, setPage] = useState(1);
  const list = useQuery({ ...trpc.workflows.runs.queryOptions({ workflowId, status, page, pageSize: 25 }), placeholderData: keepPreviousData, refetchInterval: 10_000 });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[undefined, ...WORKFLOW_RUN_STATUSES].map((s) => {
          const n = s ? (list.data?.counts[s] ?? 0) : undefined;
          return (
            <button
              key={s ?? "all"}
              onClick={() => (setStatus(s), setPage(1))}
              aria-pressed={status === s}
              className={cn("rounded-full border px-3 py-1 text-sm", status === s ? "border-navy bg-brand-tint font-medium text-navy" : "border-line text-ink-muted hover:text-ink")}
            >
              {s ? WORKFLOW_RUN_STATUS_LABELS[s] : "All"}
              {!!n && <span className={cn("ml-1 font-semibold", s === "FAILED" && "text-danger")}>{n}</span>}
            </button>
          );
        })}
        {workflowId && (
          <Link to="/workflows/runs" className="ml-2 text-sm text-link hover:underline">
            Show every workflow
          </Link>
        )}
      </div>
      {!!list.data?.failedEvents && (
        <p className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <AlertTriangle className="size-4" aria-hidden /> {list.data.failedEvents} event{list.data.failedEvents === 1 ? "" : "s"} couldn't be processed.{" "}
          <Link to="/workflows/events" className="font-medium underline">
            See events
          </Link>
        </p>
      )}
      <ErrorNotice error={list.error} className="mb-4" />
      <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {list.isPending ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title="No runs" description="A run is recorded every time an active workflow's event happens." />
        ) : (
          <>
            <Table head={["Run", "Workflow", "Status", "Steps", "Started"]} minWidth={900}>
              {list.data.items.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(`/workflows/runs/${r.id}`)}>
                  <td>
                    <Link to={`/workflows/runs/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-link hover:text-navy">
                      {r.triggerReference ?? "Run"}
                    </Link>
                    <p className="text-[13px] text-ink-muted">{r.trigger ? triggerLabel(r.trigger) : ""}</p>
                  </td>
                  <td>
                    {r.workflow.name} <span className="text-ink-muted">v{r.workflow.version}</span>
                  </td>
                  <td className="max-w-72">
                    <RunStatusBadge status={r.status} />
                    {r.error && r.status !== "SUCCEEDED" && <p className="mt-1 truncate text-[13px] text-ink-muted" title={r.error}>{r.error}</p>}
                    {r.nextAttemptAt && r.attempts > 0 && <p className="text-[13px] text-amber-700">Retrying {formatDateTime(r.nextAttemptAt)}</p>}
                  </td>
                  <td className="text-ink-muted">
                    {r.steps.done}/{r.steps.total}
                  </td>
                  <td className="whitespace-nowrap text-ink-muted">{formatDateTime(r.createdAt)}</td>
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

/** Business events published by the modules, and how many runs each started. */
export function EventList() {
  const trpc = useTRPC();
  const [page, setPage] = useState(1);
  const list = useQuery({ ...trpc.workflows.events.queryOptions({ page, pageSize: 25 }), placeholderData: keepPreviousData });
  return (
    <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <ErrorNotice error={list.error} className="m-4" />
      {list.isPending ? (
        <Spinner />
      ) : !list.data?.items.length ? (
        <EmptyState title="No events yet" description="Events are recorded when leads and tickets are created, tickets escalated, customer statuses change or documents are rejected." />
      ) : (
        <>
          <Table head={["Event", "Record", "Status", "Runs started", "When"]} minWidth={800}>
            {list.data.items.map((e) => (
              <tr key={e.id}>
                <td>{triggerLabel(e.type)}</td>
                <td className="font-mono text-[13px]">{e.reference}</td>
                <td className="max-w-72">
                  <Badge tone={e.status === "PROCESSED" ? "green" : e.status === "FAILED" ? "red" : "blue"}>{e.status === "PROCESSED" ? "Processed" : e.status === "FAILED" ? "Failed" : "Waiting"}</Badge>
                  {e.error && <p className="mt-1 text-[13px] text-ink-muted">{e.error}</p>}
                </td>
                <td>{e.runs > 0 ? <Link to={`/workflows/runs`} className="text-link hover:underline">{e.runs}</Link> : <span className="text-ink-muted">0</span>}</td>
                <td className="whitespace-nowrap text-ink-muted">{formatDateTime(e.createdAt)}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

const stepIcon = (status: string) =>
  status === "SUCCEEDED" ? <CheckCircle2 className="size-5 text-positive" aria-hidden /> : status === "FAILED" ? <XCircle className="size-5 text-danger" aria-hidden /> : status === "SKIPPED" ? <MinusCircle className="size-5 text-ink-muted" aria-hidden /> : <Circle className="size-5 text-ink-muted" aria-hidden />;

const OUTPUT_LINKS: Record<string, (id: string) => string> = { taskId: (id) => `/tasks?task=${id}`, leadId: (id) => `/leads/${id}`, ticketId: (id) => `/support/${id}` };

/** One run from trigger to outcome. */
export function RunTrace() {
  const { runId = "" } = useParams();
  const trpc = useTRPC();
  const invalidate = useInvalidateWorkflows();
  const trace = useQuery({ ...trpc.workflows.run.queryOptions({ id: runId }), refetchInterval: (q) => (q.state.data && ["PENDING", "RUNNING"].includes(q.state.data.run.status) ? 3000 : false) });
  const options = useQuery(trpc.workflows.options.queryOptions());
  const retry = useMutation(trpc.workflows.retryRun.mutationOptions({ onSettled: invalidate }));
  if (trace.isPending) return <Spinner />;
  if (trace.isError) return <ErrorNotice error={trace.error} />;
  const { run, workflow, event, steps, canRetry } = trace.data;
  const userName = (id: string) => options.data?.users.find((u) => u.id === id)?.name ?? "a former user";
  const payload = event?.payload as { reference?: string; fields?: Record<string, unknown> } | undefined;

  return (
    <div className="space-y-6">
      <Link to="/workflows/runs" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Runs
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-bold text-heading">{run.triggerReference}</h2>
            <RunStatusBadge status={run.status} />
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            <Link to={`/workflows/${workflow.id}`} className="text-link hover:underline">
              {workflow.name}
            </Link>{" "}
            · version {workflow.version} · {run.attempts} pass{run.attempts === 1 ? "" : "es"}
            {run.manualRetries > 0 && ` · retried by hand ${run.manualRetries}× (last by ${run.retriedBy})`}
          </p>
          {run.error && run.status !== "SUCCEEDED" && <p className="mt-2 text-sm text-danger">{run.error}</p>}
          {run.nextAttemptAt && <p className="mt-1 text-sm text-amber-700">Next try {formatDateTime(run.nextAttemptAt)}</p>}
        </div>
        {canRetry && (
          <Button onClick={() => retry.mutate({ id: run.id })} loading={retry.isPending}>
            <RefreshCw className="size-4" aria-hidden /> Retry now
          </Button>
        )}
      </header>
      <ErrorNotice error={retry.error} />

      <ol className="relative space-y-4 border-l-2 border-line pl-6">
        <TraceItem title="Event" icon={<Circle className="size-5 text-navy" aria-hidden />}>
          {event ? (
            <>
              <p>
                {triggerLabel(event.type)} · {event.actor} · {formatDateTime(event.createdAt)}
              </p>
              <dl className="mt-2 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                {Object.entries(payload?.fields ?? {}).map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className="font-mono text-ink">{v === null ? "—" : String(v)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="text-ink-muted">Event not recorded.</p>
          )}
        </TraceItem>

        <TraceItem title="Conditions" icon={run.conditions ? (run.conditions.matched ? <CheckCircle2 className="size-5 text-positive" aria-hidden /> : <MinusCircle className="size-5 text-ink-muted" aria-hidden />) : <Circle className="size-5 text-ink-muted" aria-hidden />}>
          {!run.conditions ? (
            <p className="text-ink-muted">Not evaluated yet.</p>
          ) : run.conditions.results.length === 0 ? (
            <p>No conditions: always runs.</p>
          ) : (
            <ul className="space-y-1">
              {run.conditions.results.map((c, i) => (
                <li key={i} className={c.matched ? "text-ink" : "text-ink-muted"}>
                  {c.matched ? "✓" : "✗"} {describeCondition(event?.type ?? "", { field: c.field, op: c.op as never, value: c.value as never })}
                  <span className="text-ink-muted"> (was {c.actual === null || c.actual === "" ? "empty" : String(c.actual)})</span>
                </li>
              ))}
            </ul>
          )}
        </TraceItem>

        {steps.map((s) => (
          <TraceItem key={s.id} title={`Step ${s.position + 1}: ${WORKFLOW_ACTIONS[s.type as keyof typeof WORKFLOW_ACTIONS]?.label ?? s.type}`} icon={stepIcon(s.status)}>
            {s.action && <p className="text-ink-muted">{describeAction(s.action, userName)}</p>}
            <p className="mt-1">
              {s.status === "SUCCEEDED" ? "Done" : s.status === "SKIPPED" ? "Skipped" : s.status === "FAILED" ? "Failed" : "Not done yet"}
              {s.finishedAt && ` · ${formatDateTime(s.finishedAt)}`}
              {typeof s.output?.reason === "string" && ` · ${s.output.reason}`}
            </p>
            {s.output && (
              <p className="mt-1 flex flex-wrap gap-3 text-[13px]">
                {Object.entries(s.output)
                  .filter(([k]) => OUTPUT_LINKS[k])
                  .map(([k, v]) => (
                    <Link key={k} to={OUTPUT_LINKS[k]!(String(v))} className="text-link hover:underline">
                      Open {k.replace(/Id$/, "")}
                    </Link>
                  ))}
                {typeof s.output.reference === "string" && <span className="font-mono text-ink-muted">{s.output.reference}</span>}
              </p>
            )}
            {s.attemptLog.length > 0 && (
              <ol className="mt-2 space-y-0.5 text-[13px] text-ink-muted">
                {s.attemptLog.map((a) => (
                  <li key={a.attemptNumber}>
                    Attempt {a.attemptNumber}: <span className={a.outcome === "FAILED" ? "font-medium text-danger" : a.outcome === "ERROR" ? "text-amber-700" : "text-ink"}>{a.outcome.toLowerCase()}</span> · {formatDateTime(a.finishedAt)}
                    {a.error && ` · ${a.error}`}
                  </li>
                ))}
              </ol>
            )}
          </TraceItem>
        ))}

        <TraceItem title="Outcome" icon={stepIcon(run.status === "SUCCEEDED" ? "SUCCEEDED" : run.status === "FAILED" ? "FAILED" : run.status === "PENDING" || run.status === "RUNNING" ? "PENDING" : "SKIPPED")}>
          <p>
            {WORKFLOW_RUN_STATUS_LABELS[run.status as WorkflowRunStatusCode]}
            {run.finishedAt && ` · ${formatDateTime(run.finishedAt)}`}
          </p>
        </TraceItem>
      </ol>
    </div>
  );
}

function TraceItem({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="relative">
      <span className="absolute -left-[35px] top-3 rounded-full bg-[#f6f8fb]">{icon}</span>
      <Panel>
        <PanelHeader title={title} />
        <div className="px-5 py-3 text-sm">{children}</div>
      </Panel>
    </li>
  );
}
