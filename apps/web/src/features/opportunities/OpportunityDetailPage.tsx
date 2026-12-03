import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CirclePause, RotateCcw, Trophy, XCircle } from "lucide-react";
import { Button, DetailList, ErrorNotice, Field, Modal, PageHeader, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import ActivityTimeline from "@/features/tasks/activities/ActivityTimeline";
import TasksPanel from "@/features/tasks/TasksPanel";
import LoanApplicationPanel from "./LoanApplicationPanel";
import OpportunityForm, { formToInput, opportunityToForm } from "./OpportunityForm";
import { LookupTextSelect } from "../leads/lookups";
import { StatusBadge, errorText, linkedLabel } from "./shared";

function StageStepper({ stages, current, disabled, onMove }: { stages: string[]; current: string; disabled: boolean; onMove: (s: string) => void }) {
  const list = stages.includes(current) ? stages : [...stages, current];
  const currentIndex = list.indexOf(current);
  return (
    <ol className="flex flex-wrap gap-2" aria-label="Pipeline stage">
      {list.map((stage, i) => {
        const done = i < currentIndex;
        const active = i === currentIndex;
        return (
          <li key={stage}>
            <button
              type="button"
              disabled={disabled || active}
              onClick={() => onMove(stage)}
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors disabled:cursor-default",
                active && "border-navy bg-navy font-medium text-white",
                done && "border-chart-4 bg-brand-tint text-navy",
                !active && !done && "border-line bg-white text-ink-muted",
                !disabled && !active && "hover:border-link hover:text-navy",
              )}
            >
              {done && <Check className="size-3.5" aria-hidden />}
              {stage}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export default function OpportunityDetailPage() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const canManage = can("opportunities.manage");
  const opp = useQuery(trpc.opportunities.get.queryOptions({ id }));
  const stages = useQuery(trpc.settings.pipelineStages.queryOptions());
  const [editing, setEditing] = useState(false);
  const [losing, setLosing] = useState(false);
  const [lossReason, setLossReason] = useState("");

  const invalidate = () => queryClient.invalidateQueries(trpc.opportunities.pathFilter());
  const opts = { onSuccess: invalidate };
  const move = useMutation(trpc.opportunities.moveStage.mutationOptions(opts));
  const won = useMutation(trpc.opportunities.markWon.mutationOptions(opts));
  const reopen = useMutation(trpc.opportunities.reopen.mutationOptions(opts));
  const hold = useMutation(trpc.opportunities.setOnHold.mutationOptions(opts));
  const lost = useMutation(
    trpc.opportunities.markLost.mutationOptions({
      onSuccess: async () => {
        setLosing(false);
        setLossReason("");
        await invalidate();
      },
    }),
  );
  const update = useMutation(
    trpc.opportunities.update.mutationOptions({
      onSuccess: async () => {
        setEditing(false);
        await invalidate();
      },
    }),
  );

  const back = (
    <Link to="/opportunities" className="inline-flex items-center gap-1.5 text-sm text-link hover:text-navy">
      <ArrowLeft className="size-4" /> Opportunities
    </Link>
  );

  if (opp.isPending) return <Spinner />;
  if (opp.error) {
    return (
      <div>
        <PageHeader title="Opportunity" back={back} />
        <ErrorNotice error={opp.error} />
      </div>
    );
  }

  const o = opp.data;
  const linked = linkedLabel(o);
  const closed = o.status === "WON" || o.status === "LOST";
  const actionError = move.error ?? won.error ?? reopen.error ?? hold.error;
  const weighted = o.estimatedValue && o.probability != null ? (Number(o.estimatedValue) * o.probability) / 100 : null;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={back}
        title={o.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{o.reference}</span>
            <StatusBadge status={o.status} />
            {linked && (
              <Link to={linked.href} className="text-link hover:text-navy hover:underline">
                {linked.kind}: {linked.name}
              </Link>
            )}
          </span>
        }
        actions={
          canManage && (
            <>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
              {o.status === "OPEN" && (
                <Button variant="secondary" onClick={() => hold.mutate({ id: o.id })} loading={hold.isPending}>
                  <CirclePause className="size-4" aria-hidden /> Put on hold
                </Button>
              )}
              {closed || o.status === "ON_HOLD" ? (
                <Button variant="secondary" onClick={() => reopen.mutate({ id: o.id })} loading={reopen.isPending}>
                  <RotateCcw className="size-4" aria-hidden /> Reopen
                </Button>
              ) : null}
              {o.status !== "LOST" && (
                <Button variant="secondary" onClick={() => setLosing(true)}>
                  <XCircle className="size-4" aria-hidden /> Mark lost
                </Button>
              )}
              {o.status !== "WON" && (
                <Button onClick={() => won.mutate({ id: o.id })} loading={won.isPending}>
                  <Trophy className="size-4" aria-hidden /> Mark won
                </Button>
              )}
            </>
          )
        }
      />

      <ErrorNotice error={actionError} className="mb-4" />

      <Panel className="mb-6">
        <PanelHeader
          title="Stage"
          description={closed ? "Reopen the opportunity to change its stage." : canManage ? "Select a stage to move this opportunity." : undefined}
        />
        <div className="px-5 py-4">
          <StageStepper
            stages={stages.data ?? []}
            current={o.stage}
            disabled={!canManage || closed || move.isPending}
            onMove={(stage) => move.mutate({ id: o.id, stage })}
          />
        </div>
      </Panel>

      {o.status === "LOST" && o.lossReason && (
        <p className="mb-6 rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-danger">
          <span className="font-medium">Lost:</span> {o.lossReason}
        </p>
      )}

      <Panel>
        <PanelHeader title="Details" />
        <div className="px-5 py-5">
          <DetailList
            items={[
              { label: "Service", value: o.service?.name ?? null },
              {
                label: "Campaign",
                value: o.campaign ? (
                  <Link to={`/campaigns/${o.campaign.id}`} className="text-link hover:underline">
                    {o.campaign.name}
                  </Link>
                ) : null,
              },
              { label: "Estimated value", value: o.estimatedValue ? formatMoney(o.estimatedValue, o.currency ?? undefined) : null },
              { label: "Probability", value: o.probability != null ? `${o.probability}%` : null },
              { label: "Weighted value", value: weighted != null ? formatMoney(weighted, o.currency ?? undefined) : null },
              { label: "Expected close", value: o.expectedCloseAt ? formatDate(o.expectedCloseAt) : null },
              { label: "Owner", value: o.owner?.name ?? "Unassigned" },
              { label: "Branch", value: o.branch.name },
              {
                label: linked?.kind ?? "Linked to",
                value: linked ? (
                  <Link to={linked.href} className="text-link hover:text-navy hover:underline">
                    {linked.name} <span className="text-ink-muted">({o.customerReference ?? o.leadReference})</span>
                  </Link>
                ) : null,
              },
              { label: "Won on", value: o.wonAt ? formatDateTime(o.wonAt) : null },
              { label: "Created", value: `${formatDateTime(o.createdAt)} by ${o.createdBy.name}` },
              { label: "Last updated", value: formatDateTime(o.updatedAt) },
            ]}
          />
          {o.description && (
            <div className="mt-5 border-t border-line pt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Description</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{o.description}</p>
            </div>
          )}
        </div>
      </Panel>

      <LoanApplicationPanel opportunityId={o.id} />

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-2">
        <TasksPanel opportunityId={o.id} />
        <ActivityTimeline opportunityId={o.id} />
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit opportunity" size="lg">
        <OpportunityForm
          mode="edit"
          initial={opportunityToForm(o)}
          initialService={o.service}
          initialCampaign={o.campaign}
          submitting={update.isPending}
          error={errorText(update.error)}
          onCancel={() => setEditing(false)}
          onSubmit={(values) => {
            const input = formToInput(values);
            update.mutate({
              id: o.id,
              name: input.name,
              description: input.description,
              estimatedValue: input.estimatedValue ?? null,
              currency: input.currency,
              probability: input.probability ?? null,
              expectedCloseAt: input.expectedCloseAt ?? null,
              ownerId: input.ownerId ?? null,
              serviceId: input.serviceId ?? null,
              campaignId: input.campaignId ?? null,
            });
          }}
        />
      </Modal>

      <Modal
        open={losing}
        onClose={() => setLosing(false)}
        title="Mark as lost"
        description="Record why this opportunity didn't go ahead."
        footer={
          <>
            <Button variant="secondary" onClick={() => setLosing(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={lost.isPending} disabled={lossReason.trim().length < 3} onClick={() => lost.mutate({ id: o.id, reason: lossReason })}>
              Mark lost
            </Button>
          </>
        }
      >
        <Field label="Reason" htmlFor="loss-reason" required error={errorText(lost.error)}>
          <LookupTextSelect id="loss-reason" listKey="LOSS_REASON" value={lossReason} onChange={setLossReason} placeholder="Choose a reason" />
        </Field>
      </Modal>
    </div>
  );
}
