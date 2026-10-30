import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check } from "lucide-react";
import {
  CAMPAIGN_CHANNEL_LABELS,
  CAMPAIGN_OBJECTIVE_INFO,
  CAMPAIGN_OBJECTIVES,
  smsSegments,
  TEMPLATE_VARIABLES,
  type Audience,
  type CampaignChannelValue,
  type CampaignObjectiveValue,
  type TemplateVariable,
} from "@mfcrm/contracts";
import { Button, DetailList, ErrorNotice, Field, Input, PageHeader, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { useCan, useDebounced, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { formError, FormErrorNotice } from "@/features/settings/shared";
import { channelLabel, Chips, dateRange, nf } from "./shared";

const CUSTOMER_STATUSES = [
  ["ACTIVE", "Active"],
  ["DORMANT", "Dormant"],
  ["INACTIVE", "Inactive"],
  ["PROSPECT", "Prospect"],
  ["RESTRICTED", "Restricted"],
] as const;
const CUSTOMER_TYPES = [
  ["INDIVIDUAL", "Individuals"],
  ["BUSINESS", "Businesses"],
] as const;
const LEAD_STATUSES = [
  ["NEW", "New"],
  ["CONTACTED", "Contacted"],
  ["INTERESTED", "Interested"],
  ["QUALIFICATION", "In qualification"],
  ["QUALIFIED", "Qualified"],
] as const;

const emptyAudience = (): Audience => ({
  source: "CUSTOMERS",
  branchIds: [],
  customerStatuses: [],
  customerTypes: [],
  tagIds: [],
  hasOverdueLoan: undefined,
  leadStatuses: [],
  serviceIds: [],
  extraNumbers: [],
});

const toDateInput = (d: Date | string | null | undefined) => {
  if (!d) return "";
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const startOfDay = (s: string) => new Date(`${s}T00:00:00`);
const endOfDay = (s: string) => new Date(`${s}T23:59:59`);

interface Plan {
  name: string;
  description: string;
  objective: CampaignObjectiveValue;
  channel: CampaignChannelValue;
  medium: string;
  serviceId: string;
  branchId: string;
  ownerId: string;
  startsAt: string;
  endsAt: string;
  budget: string;
  targetLeads: string;
  targetConversions: string;
  attributionDays: string;
}

function Stepper({ steps, step, onStep }: { steps: string[]; step: number; onStep: (i: number) => void }) {
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-3 text-sm">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-3">
          <button type="button" onClick={() => i < step && onStep(i)} disabled={i >= step} className="flex items-center gap-3 disabled:cursor-default">
            <span
              className={cn(
                "grid size-7 place-items-center rounded-full text-xs font-semibold",
                i < step ? "bg-navy text-white" : i === step ? "border-2 border-navy text-navy" : "bg-surface text-ink-muted",
              )}
            >
              {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
            </span>
            <span className={cn(i === step ? "font-semibold text-ink" : "text-ink-muted")}>{s}</span>
          </button>
          {i < steps.length - 1 && <span className="hidden h-px w-8 bg-line sm:block" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export default function CampaignForm() {
  const { id } = useParams();
  const editing = !!id;
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const can = useCan();
  const me = useMe();
  const canBulk = can("communications.bulk");
  const allBranches = can("data.all_branches");

  const existing = useQuery({ ...trpc.campaigns.get.queryOptions({ id: id ?? "" }), enabled: editing });
  const branches = useQuery(trpc.branches.options.queryOptions());
  const services = useQuery(trpc.settings.serviceOptions.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());
  const tags = useQuery(trpc.settings.tagOptions.queryOptions());
  const templates = useQuery({ ...trpc.omnichannel.broadcasts.templateOptions.queryOptions(), enabled: canBulk });

  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState(!editing);
  const [plan, setPlan] = useState<Plan>({
    name: "",
    description: "",
    objective: "LEAD_GENERATION",
    channel: "SMS",
    medium: "",
    serviceId: "",
    branchId: "",
    ownerId: "",
    startsAt: toDateInput(new Date()),
    endsAt: toDateInput(new Date(Date.now() + 30 * 86_400_000)),
    budget: "",
    targetLeads: "",
    targetConversions: "",
    attributionDays: "30",
  });
  const [audience, setAudience] = useState<Audience>(emptyAudience());
  const [extraNumbersText, setExtraNumbersText] = useState("");
  const [body, setBody] = useState("");
  const [templateId, setTemplateId] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // Prefill when editing.
  useEffect(() => {
    if (!editing || loaded || !existing.data) return;
    const c = existing.data;
    setPlan({
      name: c.name,
      description: c.description ?? "",
      objective: c.objective as CampaignObjectiveValue,
      channel: (c.channel === "SMS" || c.channel === "WHATSAPP" ? c.channel : "OTHER") as CampaignChannelValue,
      medium: c.medium ?? "",
      serviceId: c.serviceId ?? "",
      branchId: c.branchId ?? "",
      ownerId: c.ownerId ?? "",
      startsAt: toDateInput(c.startsAt),
      endsAt: toDateInput(c.endsAt),
      budget: c.budget ?? "",
      targetLeads: c.targetLeads?.toString() ?? "",
      targetConversions: c.targetConversions?.toString() ?? "",
      attributionDays: String(c.attributionDays),
    });
    if (c.audience) {
      const a = { ...emptyAudience(), ...(c.audience as Partial<Audience>) };
      setAudience(a);
      setExtraNumbersText(a.extraNumbers.join("\n"));
    }
    setBody(c.messageBody ?? "");
    setTemplateId(c.templateId ?? "");
    setLoaded(true);
  }, [editing, loaded, existing.data]);

  // Non-all-branch users must pick one of their branches.
  useEffect(() => {
    if (!allBranches && !plan.branchId && branches.data?.length && me) {
      const mine = branches.data.find((b) => me.branchIds.includes(b.id));
      if (mine) setPlan((p) => ({ ...p, branchId: mine.id }));
    }
  }, [allBranches, plan.branchId, branches.data, me]);

  const messaging = plan.channel !== "OTHER";
  const steps = messaging ? ["Plan", "Audience & message", "Review"] : ["Plan", "Review"];
  const reviewStep = steps.length - 1;
  const set = <K extends keyof Plan>(k: K, v: Plan[K]) => setPlan((p) => ({ ...p, [k]: v }));

  const fullAudience = useMemo<Audience>(
    () => ({
      ...audience,
      extraNumbers: extraNumbersText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5000),
    }),
    [audience, extraNumbersText],
  );
  const template = templates.data?.find((t) => t.id === templateId);
  const messageText = template?.body ?? body;
  const segments = smsSegments(messageText || " ");

  // Live recipient count (needs the bulk SMS permission, which owns the preview).
  const preview = useMutation(trpc.omnichannel.broadcasts.preview.mutationOptions());
  const previewKey = useDebounced(JSON.stringify({ a: fullAudience, b: messageText }), 600);
  useEffect(() => {
    if (!canBulk || !messaging || step !== 1) return;
    preview.mutate({ audience: fullAudience, body: messageText || "Hello {{first_name}}" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, step, canBulk, messaging]);

  const insertVariable = (v: TemplateVariable) => {
    const el = bodyRef.current;
    const token = `{{${v}}}`;
    if (!el) return setBody((b) => b + token);
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + token + body.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const payload = () => ({
    name: plan.name,
    description: plan.description || undefined,
    objective: plan.objective,
    channel: plan.channel,
    medium: plan.channel === "OTHER" ? plan.medium || undefined : undefined,
    serviceId: plan.serviceId || null,
    branchId: plan.branchId || null,
    ownerId: plan.ownerId || null,
    startsAt: plan.startsAt ? startOfDay(plan.startsAt) : new Date(),
    endsAt: plan.endsAt ? endOfDay(plan.endsAt) : new Date(),
    budget: plan.budget.trim() || null,
    targetLeads: plan.targetLeads ? Number(plan.targetLeads) : null,
    targetConversions: plan.targetConversions ? Number(plan.targetConversions) : null,
    attributionDays: Number(plan.attributionDays) || 30,
    audience: messaging ? fullAudience : null,
    messageBody: messaging && !templateId ? body || undefined : undefined,
    templateId: messaging && templateId ? templateId : null,
  });

  const create = useMutation(trpc.campaigns.create.mutationOptions());
  const update = useMutation(trpc.campaigns.update.mutationOptions());
  const submit = useMutation(trpc.campaigns.submit.mutationOptions());
  const saving = create.isPending || update.isPending || submit.isPending;
  const err = formError(create.error ?? update.error ?? submit.error);

  async function save(andSubmit: boolean) {
    let campaignId = id;
    if (editing) await update.mutateAsync({ id: id!, ...payload() });
    else campaignId = (await create.mutateAsync(payload())).id;
    if (andSubmit) await submit.mutateAsync({ id: campaignId! });
    await queryClient.invalidateQueries(trpc.campaigns.pathFilter());
    navigate(`/campaigns/${campaignId}`);
  }

  const planValid = plan.name.trim().length >= 3 && plan.startsAt && plan.endsAt && plan.endsAt >= plan.startsAt && (plan.channel !== "OTHER" || plan.medium.trim());
  const messageValid = !messaging || !!(templateId || body.trim());

  if (editing && (existing.isPending || !loaded)) return existing.isError ? <ErrorNotice error={existing.error} /> : <Spinner />;
  if (editing && existing.data && !existing.data.permissions.canEdit) {
    return (
      <div className="mx-auto max-w-3xl">
        <ErrorNotice error={{ message: "Only draft campaigns (or ones awaiting approval) can be edited." }} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={editing ? "Edit campaign" : "New campaign"}
        back={
          <Link to={editing ? `/campaigns/${id}` : "/campaigns"} className="inline-flex items-center gap-1 text-sm text-link hover:underline">
            <ArrowLeft className="size-4" aria-hidden /> {editing ? "Back to campaign" : "Campaigns"}
          </Link>
        }
      />
      <Stepper steps={steps} step={step} onStep={setStep} />

      {step === 0 && (
        <Panel>
          <PanelHeader title="Plan" description="What the campaign is for, who runs it and how you'll judge it." />
          <div className="grid gap-5 p-5 sm:grid-cols-2">
            <Field label="Campaign name" required htmlFor="name" className="sm:col-span-2" error={err.fields.name}>
              <Input id="name" value={plan.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Kitwe salary advance push – November" />
            </Field>

            <div className="space-y-1.5 sm:col-span-2">
              <p className="text-sm font-medium text-ink">Objective</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {CAMPAIGN_OBJECTIVES.map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => set("objective", o)}
                    className={cn(
                      "rounded-lg border px-3 py-2.5 text-left transition-colors",
                      plan.objective === o ? "border-navy bg-brand-tint" : "border-line bg-white hover:bg-surface",
                    )}
                  >
                    <span className="block text-sm font-medium text-ink">{CAMPAIGN_OBJECTIVE_INFO[o].label}</span>
                    <span className="block text-xs text-ink-muted">{CAMPAIGN_OBJECTIVE_INFO[o].description}</span>
                  </button>
                ))}
              </div>
            </div>

            <Field label="Channel" required>
              <div className="flex gap-2">
                {(["SMS", "WHATSAPP", "OTHER"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => set("channel", c)}
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2 text-sm transition-colors",
                      plan.channel === c ? "border-navy bg-navy text-white" : "border-line bg-white text-ink hover:bg-surface",
                    )}
                  >
                    {CAMPAIGN_CHANNEL_LABELS[c]}
                  </button>
                ))}
              </div>
            </Field>
            {plan.channel === "OTHER" ? (
              <Field label="How it reaches people" required htmlFor="medium" hint="e.g. Radio, roadshow, market day, Facebook" error={err.fields.medium}>
                <Input id="medium" value={plan.medium} onChange={(e) => set("medium", e.target.value)} />
              </Field>
            ) : (
              <p className="self-end pb-2 text-xs text-ink-muted">Messages are sent as bulk {plan.channel === "SMS" ? "SMS" : "WhatsApp"} waves from the campaign once it's approved.</p>
            )}

            <Field label="Service promoted" htmlFor="service">
              <Select id="service" value={plan.serviceId} onChange={(e) => set("serviceId", e.target.value)}>
                <option value="">None in particular</option>
                {services.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Branch" htmlFor="branch" hint={allBranches ? "Leave empty for an organisation-wide campaign" : undefined}>
              <Select id="branch" value={plan.branchId} onChange={(e) => set("branchId", e.target.value)}>
                {allBranches && <option value="">All branches</option>}
                {branches.data
                  ?.filter((b) => allBranches || me?.branchIds.includes(b.id))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </Select>
            </Field>

            <Field label="Starts" required htmlFor="starts">
              <Input id="starts" type="date" value={plan.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
            </Field>
            <Field label="Ends" required htmlFor="ends" error={err.fields.endsAt ?? (plan.endsAt && plan.startsAt && plan.endsAt < plan.startsAt ? "Ends before it starts" : undefined)}>
              <Input id="ends" type="date" value={plan.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
            </Field>

            <Field label="Budget (ZMW)" htmlFor="budget" error={err.fields.budget}>
              <Input id="budget" inputMode="decimal" value={plan.budget} onChange={(e) => set("budget", e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="Owner" htmlFor="owner" hint="Who runs the campaign day to day (defaults to you)">
              <Select id="owner" value={plan.ownerId} onChange={(e) => set("ownerId", e.target.value)}>
                <option value="">Me</option>
                {users.data?.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Target leads" htmlFor="tl">
              <Input id="tl" type="number" min={0} value={plan.targetLeads} onChange={(e) => set("targetLeads", e.target.value)} />
            </Field>
            <Field label="Target conversions" htmlFor="tc">
              <Input id="tc" type="number" min={0} value={plan.targetConversions} onChange={(e) => set("targetConversions", e.target.value)} />
            </Field>

            <Field label="Attribution window (days)" htmlFor="attr" hint="Replies within this many days of a campaign message count as responses">
              <Input id="attr" type="number" min={1} max={180} value={plan.attributionDays} onChange={(e) => set("attributionDays", e.target.value)} />
            </Field>
            <Field label="Description" htmlFor="desc" className="sm:col-span-2">
              <Textarea id="desc" value={plan.description} onChange={(e) => set("description", e.target.value)} placeholder="Goal, key message, anything the approver should know." />
            </Field>
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button onClick={() => setStep(1)} disabled={!planValid}>
              Continue
            </Button>
          </div>
        </Panel>
      )}

      {step === 1 && messaging && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-6">
            <Panel>
              <PanelHeader title="Audience" description="Who the campaign's messages go to. Opted-out, invalid and duplicate numbers are removed automatically." />
              <div className="space-y-5 p-5">
                <Field label="Send to">
                  <div className="flex gap-2">
                    {(["CUSTOMERS", "LEADS"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setAudience((a) => ({ ...a, source: s }))}
                        className={cn(
                          "flex-1 rounded-lg border px-3 py-2 text-sm",
                          audience.source === s ? "border-navy bg-navy text-white" : "border-line bg-white text-ink hover:bg-surface",
                        )}
                      >
                        {s === "CUSTOMERS" ? "Customers" : "Open leads"}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Branches" hint="None selected = every branch you can see">
                  <Chips
                    options={(branches.data ?? []).filter((b) => allBranches || me?.branchIds.includes(b.id)).map((b) => [b.id, b.name] as const)}
                    value={audience.branchIds}
                    onChange={(v) => setAudience((a) => ({ ...a, branchIds: v }))}
                  />
                </Field>
                {audience.source === "CUSTOMERS" ? (
                  <>
                    <Field label="Customer status" hint="None selected = all except archived">
                      <Chips options={CUSTOMER_STATUSES} value={audience.customerStatuses} onChange={(v) => setAudience((a) => ({ ...a, customerStatuses: v }))} />
                    </Field>
                    <Field label="Customer type">
                      <Chips options={CUSTOMER_TYPES} value={audience.customerTypes} onChange={(v) => setAudience((a) => ({ ...a, customerTypes: v }))} />
                    </Field>
                    {(tags.data?.length ?? 0) > 0 && (
                      <Field label="Tags">
                        <Chips options={(tags.data ?? []).map((t) => [t.id, t.name] as const)} value={audience.tagIds} onChange={(v) => setAudience((a) => ({ ...a, tagIds: v }))} />
                      </Field>
                    )}
                    <label className="flex items-center gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={!!audience.hasOverdueLoan}
                        onChange={(e) => setAudience((a) => ({ ...a, hasOverdueLoan: e.target.checked || undefined }))}
                        className="size-4 accent-navy"
                      />
                      Only customers with an overdue LMS loan
                    </label>
                  </>
                ) : (
                  <>
                    <Field label="Lead status" hint="None selected = all open leads">
                      <Chips options={LEAD_STATUSES} value={audience.leadStatuses} onChange={(v) => setAudience((a) => ({ ...a, leadStatuses: v }))} />
                    </Field>
                    <Field label="Service of interest">
                      <Chips options={(services.data ?? []).map((s) => [s.id, s.name] as const)} value={audience.serviceIds} onChange={(v) => setAudience((a) => ({ ...a, serviceIds: v }))} />
                    </Field>
                  </>
                )}
                <Field label="Extra numbers" hint="One per line, e.g. pasted from Excel">
                  <Textarea value={extraNumbersText} onChange={(e) => setExtraNumbersText(e.target.value)} placeholder={"0971234567\n0961234567"} className="min-h-24 font-mono" />
                </Field>
              </div>
            </Panel>

            <Panel>
              <PanelHeader title="Message" description="The default text for this campaign's waves. You can adjust it on each wave." />
              <div className="space-y-4 p-5">
                {plan.channel === "SMS" && canBulk && (templates.data?.length ?? 0) > 0 && (
                  <Field label="Template" htmlFor="tpl">
                    <Select id="tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                      <option value="">Write my own</option>
                      {templates.data?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {template ? (
                  <p className="whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-sm text-ink">{template.body}</p>
                ) : (
                  <>
                    <Field label="Message" htmlFor="body" error={err.fields.messageBody}>
                      <Textarea id="body" ref={bodyRef} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-32" placeholder="Dear {{first_name}}, …" />
                    </Field>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).map((v) => (
                        <button
                          key={v}
                          type="button"
                          title={TEMPLATE_VARIABLES[v]}
                          onClick={() => insertVariable(v)}
                          className="rounded-md border border-line bg-white px-2 py-0.5 font-mono text-xs text-link hover:bg-surface"
                        >
                          {`{{${v}}}`}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {plan.channel === "SMS" && messageText && (
                  <p className={cn("text-xs", segments.segments > 1 ? "text-amber-700" : "text-ink-muted")}>
                    {segments.segments} SMS part{segments.segments === 1 ? "" : "s"} · {segments.encoding === "UCS-2" ? "Unicode (emoji or special characters use more parts)" : `${segments.remainingInSegment} characters left in this part`}
                  </p>
                )}
              </div>
            </Panel>
          </div>

          <Panel className="lg:sticky lg:top-24">
            <PanelHeader title="Recipients" />
            <div className="space-y-2 px-5 py-4 text-sm">
              {!canBulk ? (
                <p className="text-ink-muted">The live count needs the bulk SMS permission. The audience is checked again when each wave is sent.</p>
              ) : preview.isPending && !preview.data ? (
                <p className="text-ink-muted">Counting…</p>
              ) : preview.error ? (
                <p className="text-danger">{preview.error.message}</p>
              ) : preview.data ? (
                <>
                  <p className="text-3xl font-bold tabular-nums text-ink">{nf.format(preview.data.total)}</p>
                  <p className="text-ink-muted">people will receive each wave</p>
                  <ul className="space-y-1 border-t border-line pt-2 text-xs text-ink-muted">
                    <li>{nf.format(preview.data.optedOut)} opted out (left out)</li>
                    <li>{nf.format(preview.data.invalid)} invalid numbers</li>
                    <li>{nf.format(preview.data.duplicates)} duplicates</li>
                    {plan.channel === "SMS" && <li>≈ {nf.format(preview.data.estimatedSegments)} SMS parts per wave</li>}
                  </ul>
                  {preview.data.sample[0] && (
                    <div className="border-t border-line pt-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Example</p>
                      <p className="mt-1 text-xs text-ink">{preview.data.sample[0].message}</p>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </Panel>

          <div className="flex justify-between lg:col-span-2">
            <Button variant="secondary" onClick={() => setStep(0)}>
              Back
            </Button>
            <Button onClick={() => setStep(2)} disabled={!messageValid}>
              Continue
            </Button>
          </div>
        </div>
      )}

      {step === reviewStep && (
        <Panel>
          <PanelHeader title="Review" description="Save as a draft to keep working on it, or submit it for approval. Someone other than you must approve it." />
          <div className="space-y-5 p-5">
            <DetailList
              items={[
                { label: "Name", value: plan.name },
                { label: "Objective", value: CAMPAIGN_OBJECTIVE_INFO[plan.objective].label },
                { label: "Channel", value: channelLabel(plan.channel, plan.medium) },
                { label: "Dates", value: dateRange(plan.startsAt ? startOfDay(plan.startsAt) : null, plan.endsAt ? endOfDay(plan.endsAt) : null) },
                { label: "Service", value: services.data?.find((s) => s.id === plan.serviceId)?.name ?? "None in particular" },
                { label: "Branch", value: branches.data?.find((b) => b.id === plan.branchId)?.name ?? "All branches" },
                { label: "Budget", value: plan.budget ? formatMoney(plan.budget, "ZMW") : "Not set" },
                { label: "Targets", value: `${plan.targetLeads || "—"} leads · ${plan.targetConversions || "—"} conversions` },
                ...(messaging
                  ? [
                      { label: "Audience", value: `${audience.source === "CUSTOMERS" ? "Customers" : "Open leads"}${fullAudience.extraNumbers.length ? ` + ${fullAudience.extraNumbers.length} extra numbers` : ""}${preview.data ? ` (≈ ${nf.format(preview.data.total)} people)` : ""}` },
                      { label: "Message", value: <span className="whitespace-pre-wrap">{messageText || "—"}</span> },
                    ]
                  : []),
              ]}
            />
            <FormErrorNotice message={err.message} />
          </div>
          <div className="flex flex-wrap justify-between gap-2 border-t border-line px-5 py-3">
            <Button variant="secondary" onClick={() => setStep(reviewStep - 1)}>
              Back
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={saving && !submit.isPending} disabled={saving} onClick={() => save(false).catch(() => {})}>
                Save draft
              </Button>
              <Button loading={submit.isPending} disabled={saving} onClick={() => save(true).catch(() => {})}>
                Submit for approval
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
