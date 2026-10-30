import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, CheckCircle2, CirclePause, CirclePlay, Flag, Pencil, Send, ThumbsDown, ThumbsUp } from "lucide-react";
import { CAMPAIGN_OBJECTIVE_INFO, LEAD_JOURNEY_PHASE_INFO, type Audience, type CampaignObjectiveValue, type LeadJourneyPhase } from "@mfcrm/contracts";
import { Badge, Button, DetailList, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Spinner, Table, Textarea } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ConfirmModal, formError } from "@/features/settings/shared";
import { CampaignStatusBadge, channelLabel, dateRange, nf, ObjectiveBadge, RoiValue, type CampaignDetailData } from "./shared";

type Action = "submit" | "approve" | "start" | "pause" | "resume" | "complete" | "cancel";
const ACTION_COPY: Record<Action, { title: string; body: string; confirm: string; danger?: boolean }> = {
  submit: { title: "Submit for approval?", body: "Someone other than you with campaign approval rights will review it. You can't edit it while it's awaiting approval unless you pull it back to draft by editing.", confirm: "Submit" },
  approve: { title: "Approve this campaign?", body: "Once approved, its message waves can be sent without a separate bulk SMS approval.", confirm: "Approve" },
  start: { title: "Start the campaign?", body: "Marks the campaign as running. Sending the first message wave also starts it automatically.", confirm: "Start" },
  pause: { title: "Pause the campaign?", body: "No new waves should be sent while it's paused. Waves already sending will finish.", confirm: "Pause" },
  resume: { title: "Resume the campaign?", body: "Marks the campaign as running again.", confirm: "Resume" },
  complete: { title: "Mark as completed?", body: "The campaign stops accepting new waves. Leads and conversions keep counting towards it.", confirm: "Complete" },
  cancel: { title: "Cancel the campaign?", body: "Waves that haven't started are cancelled too. Sends already under way finish normally. This can't be undone.", confirm: "Cancel campaign", danger: true },
};

function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-white px-4 py-3.5">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</p>
      <p className={cn("mt-1 truncate text-xl font-bold tabular-nums", tone === "good" ? "text-positive" : tone === "bad" ? "text-danger" : "text-ink")}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

function Funnel({ steps }: { steps: { label: string; value: number }[] }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  const fills = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5", "bg-positive"];
  return (
    <ul className="space-y-3">
      {steps.map((s, i) => (
        <li key={s.label} className="grid grid-cols-[7rem_1fr_4.5rem] items-center gap-3 text-sm">
          <span className="text-ink-muted">{s.label}</span>
          <div className="h-5 overflow-hidden rounded bg-chart-track" title={`${s.label}: ${nf.format(s.value)}`}>
            <div className={cn("h-full rounded", fills[i])} style={{ width: `${(s.value / max) * 100}%` }} />
          </div>
          <span className="text-right font-semibold tabular-nums text-ink">{nf.format(s.value)}</span>
        </li>
      ))}
    </ul>
  );
}

const SERIES = [
  { key: "delivered", label: "Messages delivered", fill: "bg-chart-4" },
  { key: "leads", label: "Leads", fill: "bg-chart-2" },
  { key: "conversions", label: "Conversions", fill: "bg-positive" },
] as const;

/** Grouped daily bars (each series scaled to its own maximum would mislead, so all share one axis). */
function DailyChart({ days }: { days: CampaignDetailData["metrics"]["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.flatMap((d) => [d.delivered, d.leads, d.conversions]));
  if (days.length === 0) return <p className="text-sm text-ink-muted">No days to show yet.</p>;
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const every = Math.ceil(days.length / 10);
  return (
    <div>
      <div className="relative flex h-40 items-end gap-1 border-b border-line" aria-hidden>
        {days.map((d, i) => (
          <div key={d.day} className="relative flex h-full flex-1 items-end justify-center gap-[2px]" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            {SERIES.map((s) => (
              <div key={s.key} className={cn("w-full max-w-2 rounded-t-sm", s.fill, hover !== null && hover !== i && "opacity-50")} style={{ height: `${(d[s.key] / max) * 100}%` }} />
            ))}
            {hover === i && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-44 -translate-x-1/2 rounded-lg border border-line bg-white p-3 text-xs shadow-lg">
                <p className="mb-1 font-semibold text-ink">{label(d.day)}</p>
                {SERIES.map((s) => (
                  <p key={s.key} className="flex justify-between text-ink-muted">
                    <span className="flex items-center gap-1.5">
                      <span className={cn("size-2 rounded-sm", s.fill)} /> {s.label}
                    </span>
                    <span className="font-medium tabular-nums text-ink">{d[s.key]}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-1 text-[10px] text-ink-muted" aria-hidden>
        {days.map((d, i) => (
          <span key={d.day} className="flex-1 text-center">
            {i % every === 0 ? label(d.day) : ""}
          </span>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-muted">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", s.fill)} aria-hidden /> {s.label}
          </li>
        ))}
      </ul>
      <table className="sr-only">
        <caption>Daily campaign results</caption>
        <thead>
          <tr>
            <th>Day</th>
            {SERIES.map((s) => (
              <th key={s.key}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th>{d.day}</th>
              {SERIES.map((s) => (
                <td key={s.key}>{d[s.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function audienceSummary(a: unknown) {
  if (!a || typeof a !== "object") return "—";
  const x = a as Partial<Audience>;
  const parts = [x.source === "LEADS" ? "Open leads" : "Customers"];
  if (x.branchIds?.length) parts.push(`${x.branchIds.length} branch${x.branchIds.length === 1 ? "" : "es"}`);
  if (x.customerStatuses?.length) parts.push(x.customerStatuses.map(humanize).join(", "));
  if (x.leadStatuses?.length) parts.push(x.leadStatuses.map(humanize).join(", "));
  if (x.tagIds?.length) parts.push(`${x.tagIds.length} tag${x.tagIds.length === 1 ? "" : "s"}`);
  if (x.serviceIds?.length) parts.push(`${x.serviceIds.length} service${x.serviceIds.length === 1 ? "" : "s"}`);
  if (x.hasOverdueLoan) parts.push("with an overdue loan");
  if (x.extraNumbers?.length) parts.push(`+ ${x.extraNumbers.length} extra numbers`);
  return parts.join(" · ");
}

export default function CampaignDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const campaign = useQuery(trpc.campaigns.get.queryOptions({ id }));
  const [action, setAction] = useState<Action | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [spendOpen, setSpendOpen] = useState(false);
  const [spend, setSpend] = useState("");

  const done = async () => {
    await queryClient.invalidateQueries(trpc.campaigns.pathFilter());
    setAction(null);
  };
  const mutations = {
    submit: useMutation(trpc.campaigns.submit.mutationOptions({ onSuccess: done })),
    approve: useMutation(trpc.campaigns.approve.mutationOptions({ onSuccess: done })),
    start: useMutation(trpc.campaigns.start.mutationOptions({ onSuccess: done })),
    pause: useMutation(trpc.campaigns.pause.mutationOptions({ onSuccess: done })),
    resume: useMutation(trpc.campaigns.resume.mutationOptions({ onSuccess: done })),
    complete: useMutation(trpc.campaigns.complete.mutationOptions({ onSuccess: done })),
    cancel: useMutation(trpc.campaigns.cancel.mutationOptions({ onSuccess: done })),
  };
  const reject = useMutation(
    trpc.campaigns.reject.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.campaigns.pathFilter());
        setRejecting(false);
        setReason("");
      },
    }),
  );
  const recordSpend = useMutation(
    trpc.campaigns.recordSpend.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.campaigns.pathFilter());
        setSpendOpen(false);
      },
    }),
  );

  if (campaign.isPending) return <Spinner />;
  if (campaign.isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Link to="/campaigns" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Campaigns
        </Link>
        <ErrorNotice error={campaign.error} className="mt-4" />
      </div>
    );
  }

  const c = campaign.data;
  const m = c.metrics;
  const p = c.permissions;
  const currency = c.currency ?? "ZMW";
  const messaging = c.channel !== "OTHER";
  const status = c.status;
  const can = {
    submit: p.canManage && status === "DRAFT",
    approve: p.canApprove,
    start: p.canManage && (status === "APPROVED" || status === "SCHEDULED"),
    pause: p.canManage && status === "RUNNING",
    resume: p.canManage && status === "PAUSED",
    complete: p.canManage && ["APPROVED", "SCHEDULED", "RUNNING", "PAUSED"].includes(status),
    cancel: p.canManage && !["COMPLETED", "CANCELLED"].includes(status),
  };
  const current = action ? mutations[action] : null;

  return (
    <div className="mx-auto max-w-[1400px]">
      <Link to="/campaigns" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Campaigns
      </Link>

      <header className="mt-3 rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-heading">{c.name}</h1>
              <CampaignStatusBadge status={c.status} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
              <span className="font-mono text-ink">{c.reference}</span>
              <span aria-hidden>·</span>
              <ObjectiveBadge objective={c.objective} />
              <span aria-hidden>·</span>
              <span>{channelLabel(c.channel, c.medium)}</span>
              <span aria-hidden>·</span>
              <span>{dateRange(c.startsAt, c.endsAt)}</span>
              <span aria-hidden>·</span>
              <span>Owner: {c.owner?.name ?? "—"}</span>
            </p>
            {c.rejectedReason && c.status === "DRAFT" && (
              <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-danger">Returned by the approver: {c.rejectedReason}</p>
            )}
            {c.status === "PENDING_APPROVAL" && p.isCreator && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Waiting for someone else with approval rights to review it.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {p.canEdit && (
              <Button variant="secondary" onClick={() => navigate(`/campaigns/${c.id}/edit`)}>
                <Pencil className="size-4" aria-hidden /> Edit
              </Button>
            )}
            {can.submit && (
              <Button onClick={() => setAction("submit")}>
                <Flag className="size-4" aria-hidden /> Submit for approval
              </Button>
            )}
            {can.approve && (
              <>
                <Button variant="secondary" onClick={() => setRejecting(true)}>
                  <ThumbsDown className="size-4" aria-hidden /> Return
                </Button>
                <Button onClick={() => setAction("approve")}>
                  <ThumbsUp className="size-4" aria-hidden /> Approve
                </Button>
              </>
            )}
            {can.start && (
              <Button variant="secondary" onClick={() => setAction("start")}>
                <CirclePlay className="size-4" aria-hidden /> Start
              </Button>
            )}
            {can.pause && (
              <Button variant="secondary" onClick={() => setAction("pause")}>
                <CirclePause className="size-4" aria-hidden /> Pause
              </Button>
            )}
            {can.resume && (
              <Button variant="secondary" onClick={() => setAction("resume")}>
                <CirclePlay className="size-4" aria-hidden /> Resume
              </Button>
            )}
            {can.complete && (
              <Button variant="secondary" onClick={() => setAction("complete")}>
                <CheckCircle2 className="size-4" aria-hidden /> Complete
              </Button>
            )}
            {can.cancel && (
              <Button variant="ghost" onClick={() => setAction("cancel")}>
                <Ban className="size-4" aria-hidden /> Cancel
              </Button>
            )}
            {p.canSendWave && (
              <Button onClick={() => navigate(`/omnichannel/bulk/new?campaignId=${c.id}`)}>
                <Send className="size-4" aria-hidden /> Send message wave
              </Button>
            )}
          </div>
        </div>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" aria-label="Results">
        <Kpi label="Reach" value={messaging ? nf.format(m.reach.delivered) : "Offline"} hint={messaging ? `delivered of ${nf.format(m.reach.sent)} sent` : undefined} />
        <Kpi label="Responses" value={nf.format(m.responses.conversations)} hint={m.responses.rate != null ? `${m.responses.rate}% of delivered` : `within ${c.attributionDays} days`} />
        <Kpi label="Leads" value={nf.format(m.leads.total)} hint={m.leads.target ? `target ${nf.format(m.leads.target)}` : `${m.leads.open} still open`} />
        <Kpi label="Conversions" value={nf.format(m.conversions.total)} hint={m.conversions.target ? `target ${nf.format(m.conversions.target)}` : m.leads.conversionRate != null ? `${m.leads.conversionRate}% of leads` : undefined} />
        <Kpi label="Won value" value={formatMoney(m.opportunities.wonValue ?? 0, currency)} hint={`${m.opportunities.won} won · ${m.opportunities.open} open`} />
        <Kpi
          label="Spend"
          value={m.spend.actual ? formatMoney(m.spend.actual, currency) : "—"}
          hint={
            p.canManage ? (
              <button
                onClick={() => {
                  setSpend(c.actualSpend ?? "");
                  setSpendOpen(true);
                }}
                className="text-link hover:underline"
              >
                {m.spend.actual ? "Update spend" : "Record spend"}
              </button>
            ) : c.budget ? (
              `budget ${formatMoney(c.budget, currency)}`
            ) : undefined
          }
        />
        <Kpi label="Cost per lead" value={m.spend.costPerLead ? formatMoney(m.spend.costPerLead, currency) : "—"} hint={m.spend.costPerConversion ? `${formatMoney(m.spend.costPerConversion, currency)} per conversion` : undefined} />
        <Kpi label="ROI" value={<RoiValue roi={m.spend.roi} className="text-xl" />} hint={m.spend.roi == null ? "needs spend and won value" : "won value vs spend"} />
      </section>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <div className="grid gap-6 xl:grid-cols-2">
            <Panel>
              <PanelHeader title="Funnel" description="From message to money." />
              <div className="p-5">
                <Funnel
                  steps={[
                    ...(messaging
                      ? [
                          { label: "Sent", value: m.reach.sent },
                          { label: "Delivered", value: m.reach.delivered },
                          { label: "Responded", value: m.responses.conversations },
                        ]
                      : []),
                    { label: "Leads", value: m.leads.total },
                    { label: "Converted", value: m.conversions.total },
                    { label: "Won deals", value: m.opportunities.won },
                  ]}
                />
              </div>
            </Panel>
            <Panel>
              <PanelHeader title="Day by day" description="Over the campaign period." />
              <div className="p-5">
                <DailyChart days={m.daily} />
              </div>
            </Panel>
          </div>

          {messaging && (
            <Panel>
              <PanelHeader
                title="Message waves"
                description={`Bulk sends made for this campaign${m.reach.smsParts ? ` · ${nf.format(m.reach.smsParts)} SMS parts used` : ""}.`}
                actions={
                  p.canSendWave ? (
                    <Button size="sm" onClick={() => navigate(`/omnichannel/bulk/new?campaignId=${c.id}`)}>
                      <Send className="size-4" aria-hidden /> Send wave
                    </Button>
                  ) : undefined
                }
              />
              {c.waves.length === 0 ? (
                <EmptyState
                  title="No waves sent yet"
                  description={["APPROVED", "SCHEDULED", "RUNNING"].includes(c.status) ? "Send the first wave to start reaching people." : "Waves can be sent once the campaign is approved."}
                />
              ) : (
                <Table head={["Wave", "Status", "Recipients", "Delivered", "Failed", "Started"]} minWidth={640}>
                  {c.waves.map((w) => (
                    <tr key={w.id} className="hover:bg-surface/60">
                      <td>
                        <Link to={`/omnichannel/bulk/${w.id}`} className="font-medium text-link hover:underline">
                          {w.name}
                        </Link>
                        <span className="block font-mono text-xs text-ink-muted">{w.reference}</span>
                      </td>
                      <td>
                        <Badge tone={w.status === "COMPLETED" ? "green" : w.status === "FAILED" || w.status === "CANCELLED" ? "red" : w.status === "PENDING_APPROVAL" ? "amber" : "blue"}>
                          {humanize(w.status)}
                        </Badge>
                      </td>
                      <td className="tabular-nums">{nf.format(w.recipients)}</td>
                      <td className="tabular-nums">{nf.format(w.delivered)}</td>
                      <td className={cn("tabular-nums", w.failed > 0 && "text-danger")}>{nf.format(w.failed)}</td>
                      <td className="text-ink-muted">{w.startedAt ? formatDateTime(w.startedAt) : w.scheduledAt ? `Scheduled ${formatDateTime(w.scheduledAt)}` : "—"}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Panel>
          )}

          <Panel>
            <PanelHeader title="Leads from this campaign" description="Leads created with this campaign as their source." />
            {c.leads.length === 0 ? (
              <EmptyState title="No leads yet" description='When officers capture a lead with source "Campaign" and pick this campaign, it shows here.' />
            ) : (
              <Table head={["Lead", "Journey", "Service", "Owner", "Created"]} minWidth={640}>
                {c.leads.map((l) => (
                  <tr key={l.id} className="hover:bg-surface/60">
                    <td>
                      <Link to={`/leads/${l.id}`} className="font-medium text-link hover:underline">
                        {l.name}
                      </Link>
                      <span className="block font-mono text-xs text-ink-muted">{l.reference}</span>
                    </td>
                    <td>
                      {l.status === "CONVERTED" ? (
                        <Badge tone="green">Converted</Badge>
                      ) : l.status === "LOST" || l.status === "DISQUALIFIED" ? (
                        <Badge tone="red">{humanize(l.status)}</Badge>
                      ) : (
                        <Badge tone="blue">{LEAD_JOURNEY_PHASE_INFO[l.journeyPhase as LeadJourneyPhase]?.label ?? humanize(l.journeyPhase)}</Badge>
                      )}
                    </td>
                    <td className="text-ink-muted">{l.service ?? "—"}</td>
                    <td className="text-ink-muted">{l.owner ?? "Unassigned"}</td>
                    <td className="text-ink-muted">{formatDate(l.createdAt)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Opportunities" description="Opportunities attributed to this campaign." />
            {c.opportunities.length === 0 ? (
              <EmptyState title="No opportunities yet" />
            ) : (
              <Table head={["Opportunity", "Stage", "Status", "Value"]} minWidth={560}>
                {c.opportunities.map((o) => (
                  <tr key={o.id} className="hover:bg-surface/60">
                    <td>
                      <Link to={`/opportunities/${o.id}`} className="font-medium text-link hover:underline">
                        {o.name}
                      </Link>
                      <span className="block font-mono text-xs text-ink-muted">{o.reference}</span>
                    </td>
                    <td className="text-ink-muted">{o.stage}</td>
                    <td>
                      <Badge tone={o.status === "WON" ? "green" : o.status === "LOST" ? "red" : "blue"}>{humanize(o.status)}</Badge>
                    </td>
                    <td className="tabular-nums text-ink">{formatMoney(o.estimatedValue ?? 0, o.currency ?? currency)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel>
            <PanelHeader title="Plan" />
            <div className="p-5">
              <DetailList
                items={[
                  { label: "Objective", value: CAMPAIGN_OBJECTIVE_INFO[c.objective as CampaignObjectiveValue]?.description },
                  { label: "Service", value: c.service?.name ?? "None in particular" },
                  { label: "Branch", value: c.branch?.name ?? "All branches" },
                  { label: "Budget", value: c.budget ? formatMoney(c.budget, currency) : "Not set" },
                  { label: "Targets", value: `${c.targetLeads ?? "—"} leads · ${c.targetConversions ?? "—"} conversions` },
                  { label: "Attribution window", value: `${c.attributionDays} days` },
                  ...(messaging ? [{ label: "Audience", value: audienceSummary(c.audience) }] : []),
                ]}
              />
              {messaging && (c.template?.body || c.messageBody) && (
                <div className="mt-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Message{c.template ? ` · ${c.template.name}` : ""}</p>
                  <p className="mt-1 whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-sm text-ink">{c.template?.body ?? c.messageBody}</p>
                </div>
              )}
              {c.description && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-muted">{c.description}</p>}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="History" />
            <ol className="space-y-3 p-5 text-sm">
              <li>
                <span className="font-medium text-ink">Created</span> by {c.createdBy.name}
                <span className="block text-xs text-ink-muted">{formatDateTime(c.createdAt)}</span>
              </li>
              {c.submittedAt && (
                <li>
                  <span className="font-medium text-ink">Submitted for approval</span>
                  <span className="block text-xs text-ink-muted">{formatDateTime(c.submittedAt)}</span>
                </li>
              )}
              {c.approvedAt && (
                <li>
                  <span className="font-medium text-ink">Approved</span> by {c.approvedBy?.name ?? "—"}
                  <span className="block text-xs text-ink-muted">{formatDateTime(c.approvedAt)}</span>
                </li>
              )}
              {c.completedAt && (
                <li>
                  <span className="font-medium text-ink">{c.status === "CANCELLED" ? "Cancelled" : "Completed"}</span>
                  <span className="block text-xs text-ink-muted">{formatDateTime(c.completedAt)}</span>
                </li>
              )}
            </ol>
          </Panel>
        </aside>
      </div>

      {action && current && (
        <ConfirmModal
          open
          title={ACTION_COPY[action].title}
          description={ACTION_COPY[action].body}
          confirmLabel={ACTION_COPY[action].confirm}
          danger={ACTION_COPY[action].danger}
          loading={current.isPending}
          error={current.error?.message}
          onConfirm={() => current.mutate({ id: c.id })}
          onClose={() => {
            current.reset();
            setAction(null);
          }}
        />
      )}

      <Modal
        open={rejecting}
        onClose={() => setRejecting(false)}
        title="Return to the creator"
        description="The campaign goes back to draft with your reason, so it can be fixed and resubmitted."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={reject.isPending} disabled={reason.trim().length < 3} onClick={() => reject.mutate({ id: c.id, reason })}>
              Return campaign
            </Button>
          </>
        }
      >
        <Field label="Reason" required htmlFor="reason" error={formError(reject.error).fields.reason ?? (reject.error && !formError(reject.error).fields.reason ? reject.error.message : undefined)}>
          <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What needs to change?" />
        </Field>
      </Modal>

      <Modal
        open={spendOpen}
        onClose={() => setSpendOpen(false)}
        title="Record spend"
        description="Total spent on the campaign so far (SMS, airtime, radio, printing, events…). Used for cost per lead and ROI."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSpendOpen(false)}>
              Cancel
            </Button>
            <Button loading={recordSpend.isPending} onClick={() => recordSpend.mutate({ id: c.id, actualSpend: spend.trim() })}>
              Save
            </Button>
          </>
        }
      >
        <Field label={`Amount spent (${currency})`} htmlFor="spend" error={formError(recordSpend.error).fields.actualSpend ?? (recordSpend.error && !formError(recordSpend.error).fields.actualSpend ? recordSpend.error.message : undefined)}>
          <Input id="spend" inputMode="decimal" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder="0.00" autoFocus />
        </Field>
      </Modal>
    </div>
  );
}
