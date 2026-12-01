import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ArrowLeft, BadgeCheck, CopyPlus, Info, Pause, Pencil, Play, Send, Undo2, XCircle } from "lucide-react";
import { Button, ErrorNotice, Field, Modal, Panel, PanelHeader, Spinner, Textarea } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { describeAction, describeCondition, RunStatusBadge, triggerLabel, useInvalidateWorkflows, WorkflowStatusBadge } from "./shared";

const ACTION_LABELS: Record<string, string> = {
  "workflow.created": "Created",
  "workflow.updated": "Edited",
  "workflow.version_created": "New version started",
  "workflow.submitted": "Submitted for approval",
  "workflow.withdrawn": "Withdrawn from approval",
  "workflow.approved": "Approved and activated",
  "workflow.rejected": "Sent back",
  "workflow.paused": "Paused",
  "workflow.resumed": "Resumed",
  "workflow.archived": "Archived",
};

type ReasonKind = "reject" | "pause" | "archive";

export default function WorkflowDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const navigate = useNavigate();
  const invalidate = useInvalidateWorkflows();
  const [modal, setModal] = useState<ReasonKind | null>(null);
  const detail = useQuery(trpc.workflows.get.queryOptions({ id }));
  const options = useQuery(trpc.workflows.options.queryOptions());
  const runs = useQuery(trpc.workflows.runs.queryOptions({ workflowId: id, page: 1, pageSize: 10 }));
  const opts = { onSuccess: () => invalidate() };
  const submit = useMutation(trpc.workflows.submit.mutationOptions(opts));
  const withdraw = useMutation(trpc.workflows.withdraw.mutationOptions(opts));
  const approve = useMutation(trpc.workflows.approve.mutationOptions(opts));
  const resume = useMutation(trpc.workflows.resume.mutationOptions(opts));
  const newVersion = useMutation(trpc.workflows.newVersion.mutationOptions({ onSuccess: async (r) => (await invalidate(), navigate(`/workflows/${r.id}/edit`)) }));
  const err = submit.error ?? withdraw.error ?? approve.error ?? resume.error ?? newVersion.error;

  if (detail.isPending) return <Spinner />;
  if (detail.isError) return <ErrorNotice error={detail.error} />;
  const { workflow: w, versions, history, allowed } = detail.data;
  const userName = (uid: string) => options.data?.users.find((u) => u.id === uid)?.name ?? "a former user";

  return (
    <div className="space-y-6">
      <Link to="/workflows" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Workflows
      </Link>

      <header className="rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-56">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-2xl font-bold tracking-tight text-heading">{w.name}</h2>
              <WorkflowStatusBadge status={w.status} />
              <span className="text-sm text-ink-muted">Version {w.version}</span>
            </div>
            {w.description && <p className="mt-1 max-w-2xl text-sm text-ink-muted">{w.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {allowed.edit && (
              <Button variant="secondary" onClick={() => navigate(`/workflows/${w.id}/edit`)}>
                <Pencil className="size-4" aria-hidden /> Edit
              </Button>
            )}
            {allowed.submit && (
              <Button onClick={() => submit.mutate({ id: w.id })} loading={submit.isPending}>
                <Send className="size-4" aria-hidden /> Submit for approval
              </Button>
            )}
            {allowed.withdraw && (
              <Button variant="secondary" onClick={() => withdraw.mutate({ id: w.id })} loading={withdraw.isPending}>
                <Undo2 className="size-4" aria-hidden /> Withdraw
              </Button>
            )}
            {allowed.pause && (
              <Button variant="secondary" onClick={() => setModal("pause")}>
                <Pause className="size-4" aria-hidden /> Pause
              </Button>
            )}
            {allowed.resume && (
              <Button onClick={() => resume.mutate({ id: w.id })} loading={resume.isPending}>
                <Play className="size-4" aria-hidden /> Resume
              </Button>
            )}
            {allowed.newVersion && (
              <Button variant="secondary" onClick={() => newVersion.mutate({ id: w.id })} loading={newVersion.isPending}>
                <CopyPlus className="size-4" aria-hidden /> Edit as new version
              </Button>
            )}
            {allowed.archive && (
              <Button variant="ghost" onClick={() => setModal("archive")}>
                <Archive className="size-4" aria-hidden /> Archive
              </Button>
            )}
          </div>
        </div>

        <ErrorNotice error={err} className="mt-4" />
        {w.status === "DRAFT" && w.rejectionReason && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>Sent back</strong> by {w.rejectedBy} on {formatDateTime(w.rejectedAt)}: {w.rejectionReason}
          </p>
        )}
        {w.status === "PENDING_APPROVAL" && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <Info className="size-4 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1">
              Submitted by {w.submittedBy} on {formatDateTime(w.submittedAt)}. {allowed.decide ? "Check what it does below, then approve or send it back." : (allowed.decideBlockedReason ?? "Waiting for someone with approval rights.")}
            </p>
            {allowed.decide && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setModal("reject")}>
                  <XCircle className="size-4" aria-hidden /> Send back
                </Button>
                <Button size="sm" onClick={() => approve.mutate({ id: w.id })} loading={approve.isPending}>
                  <BadgeCheck className="size-4" aria-hidden /> Approve and activate
                </Button>
              </>
            )}
          </div>
        )}
        {w.status === "PAUSED" && <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Paused on {formatDateTime(w.pausedAt)}. New events don't start runs, and runs that were waiting are cancelled.</p>}
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader title="What it does" />
            <div className="space-y-4 p-5 text-[15px]">
              <p>
                <span className="font-semibold text-heading">When</span> {triggerLabel(w.trigger).toLowerCase()}
              </p>
              <div>
                <p className="font-semibold text-heading">Only if</p>
                {w.conditions.length === 0 ? (
                  <p className="text-ink-muted">Always (no conditions)</p>
                ) : (
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {w.conditions.map((c, i) => (
                      <li key={i}>{describeCondition(w.trigger, c)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="font-semibold text-heading">Then</p>
                <ol className="mt-1 list-decimal space-y-1 pl-5">
                  {w.actions.map((a, i) => (
                    <li key={i}>{describeAction(a, userName)}</li>
                  ))}
                </ol>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Recent runs"
              actions={
                <Link to={`/workflows/runs?workflow=${w.id}`} className="text-sm font-medium text-link hover:underline">
                  All runs
                </Link>
              }
            />
            {runs.isPending ? (
              <Spinner />
            ) : !runs.data?.items.length ? (
              <p className="px-5 py-4 text-sm text-ink-muted">{w.status === "ACTIVE" ? "No runs yet. They appear when the event happens." : "No runs."}</p>
            ) : (
              <ul className="divide-y divide-line">
                {runs.data.items.map((r) => (
                  <li key={r.id}>
                    <Link to={`/workflows/runs/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-surface/60">
                      <RunStatusBadge status={r.status} />
                      <span className="min-w-40 flex-1 text-ink">{r.triggerReference}</span>
                      <span className="text-ink-muted">v{r.workflow.version}</span>
                      <span className="text-ink-muted">{formatDateTime(r.createdAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel>
            <PanelHeader title="Versions" />
            <ul className="divide-y divide-line">
              {versions.map((v) => (
                <li key={v.id} className={cn("flex items-center justify-between gap-3 px-5 py-2.5 text-sm", v.id === w.id && "bg-surface/60")}>
                  {v.id === w.id ? <span className="font-semibold text-ink">Version {v.version}</span> : <Link to={`/workflows/${v.id}`} className="text-link hover:underline">Version {v.version}</Link>}
                  <WorkflowStatusBadge status={v.status} />
                </li>
              ))}
            </ul>
          </Panel>
          <Panel>
            <PanelHeader title="History" description="Every change and decision, from the audit log." />
            <ol className="max-h-[28rem] divide-y divide-line overflow-y-auto">
              {history.map((h) => (
                <li key={h.id} className="px-5 py-2.5 text-sm">
                  <p className="text-ink">
                    <span className="font-medium">{ACTION_LABELS[h.action] ?? h.action}</span>
                    {h.version && <span className="text-ink-muted"> · v{h.version}</span>}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {h.actor} · {formatDateTime(h.at)}
                  </p>
                  {typeof h.metadata?.reason === "string" && <p className="mt-0.5 text-xs text-ink-muted">“{h.metadata.reason}”</p>}
                </li>
              ))}
            </ol>
          </Panel>
        </aside>
      </div>

      {modal && <ReasonModal kind={modal} id={w.id} onClose={() => setModal(null)} />}
    </div>
  );
}

function ReasonModal({ kind, id, onClose }: { kind: ReasonKind; id: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateWorkflows();
  const [reason, setReason] = useState("");
  const opts = { onSuccess: async () => (await invalidate(), onClose()) };
  const reject = useMutation(trpc.workflows.reject.mutationOptions(opts));
  const pause = useMutation(trpc.workflows.pause.mutationOptions(opts));
  const archive = useMutation(trpc.workflows.archive.mutationOptions(opts));
  const m = { reject, pause, archive }[kind];
  const text = {
    reject: { title: "Send back to the maker", hint: "What should change? The maker sees this.", button: "Send back" },
    pause: { title: "Pause workflow", hint: "Takes effect at once. Waiting runs are cancelled.", button: "Pause" },
    archive: { title: "Archive this version", hint: "It stops for good. You can still start a new version from it.", button: "Archive" },
  }[kind];
  return (
    <Modal
      open
      onClose={onClose}
      title={text.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={kind === "reject" ? "primary" : "danger"} loading={m.isPending} onClick={() => m.mutate({ id, reason })}>
            {text.button}
          </Button>
        </>
      }
    >
      <ErrorNotice error={m.error} className="mb-3" />
      <Field label="Reason" htmlFor="wf-reason" hint={text.hint}>
        <Textarea id="wf-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}
