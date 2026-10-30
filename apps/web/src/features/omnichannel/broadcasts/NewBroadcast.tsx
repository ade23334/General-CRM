import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CircleAlert, Loader2, Megaphone, ShieldCheck, Users } from "lucide-react";
import { smsSegments, TEMPLATE_VARIABLES, type Audience, type TemplateVariable } from "@mfcrm/contracts";
import { Badge, Button, Field, Input, Modal, Panel, PanelHeader, Select, Textarea } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan, useDebounced, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { formError, FormErrorNotice } from "@/features/settings/shared";
import { nf, type PreviewResult } from "./shared";

const CUSTOMER_STATUSES = [
  ["ACTIVE", "Active"],
  ["PROSPECT", "Prospect"],
  ["DORMANT", "Dormant"],
  ["INACTIVE", "Inactive"],
  ["RESTRICTED", "Restricted"],
] as const;
const CUSTOMER_TYPES = [
  ["INDIVIDUAL", "Individual"],
  ["BUSINESS", "Business"],
] as const;
const LEAD_STATUSES = [
  ["NEW", "New"],
  ["CONTACTED", "Contacted"],
  ["INTERESTED", "Interested"],
  ["QUALIFICATION", "Qualification"],
  ["QUALIFIED", "Qualified"],
] as const;

const PREVIEW_BODY = "Hello {{first_name}}";

/** Multi-select as toggle chips. Empty selection means "any". */
function Chips<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([v, label]) => {
        const on = value.includes(v);
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
              on ? "border-navy bg-navy text-white" : "border-line bg-white text-ink hover:bg-surface",
            )}
          >
            {on && <Check className="size-3.5" aria-hidden />}
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Stepper({ step }: { step: number }) {
  const steps = ["Audience", "Message", "Review & send"];
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-3 text-sm">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-7 place-items-center rounded-full text-xs font-semibold",
              i < step ? "bg-navy text-white" : i === step ? "border-2 border-navy text-navy" : "bg-surface text-ink-muted",
            )}
          >
            {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
          </span>
          <span className={cn(i === step ? "font-semibold text-ink" : "text-ink-muted")}>{s}</span>
          {i < steps.length - 1 && <span className="hidden h-px w-8 bg-line sm:block" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

function AudienceSummary({ preview, loading, error, viaCampaign }: { preview?: PreviewResult; loading: boolean; error?: string; viaCampaign?: boolean }) {
  return (
    <Panel className="lg:sticky lg:top-24">
      <PanelHeader title="Recipients" />
      <div className="space-y-3 px-5 py-4 text-sm">
        {error ? (
          <p className="text-danger">{error}</p>
        ) : !preview ? (
          <p className="flex items-center gap-2 text-ink-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Counting…
          </p>
        ) : (
          <>
            <p className="flex items-baseline gap-2">
              <span className="text-3xl font-bold text-ink">{nf.format(preview.total)}</span>
              <span className="text-ink-muted">will receive this SMS</span>
              {loading && <Loader2 className="size-4 animate-spin text-ink-muted" aria-hidden />}
            </p>
            <dl className="space-y-1 text-ink-muted">
              <div className="flex justify-between">
                <dt>Opted out (left out)</dt>
                <dd className="tabular-nums">{nf.format(preview.optedOut)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Invalid or missing numbers</dt>
                <dd className="tabular-nums">{nf.format(preview.invalid)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Duplicate numbers</dt>
                <dd className="tabular-nums">{nf.format(preview.duplicates)}</dd>
              </div>
            </dl>
            {preview.truncated && <p className="text-amber-700">This audience is larger than the 50,000 limit; narrow the filters.</p>}
            {preview.approvalRequired && !viaCampaign && (
              <p className="flex items-start gap-2 rounded-lg bg-[#fdf1e1] px-3 py-2 text-[#8a5a0b]">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                More than {nf.format(preview.threshold)} recipients: someone else must approve before it sends.
              </p>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-medium text-ink">{title}</p>
        {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

const toLocalInput = (d: Date) => {
  const off = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
};

export default function NewBroadcast() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const can = useCan();
  const me = useMe();
  const allBranches = can("data.all_branches");

  const [step, setStep] = useState(0);
  const [source, setSource] = useState<Audience["source"]>("CUSTOMERS");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [customerStatuses, setCustomerStatuses] = useState<Audience["customerStatuses"]>(["ACTIVE"]);
  const [customerTypes, setCustomerTypes] = useState<Audience["customerTypes"]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [hasOverdueLoan, setHasOverdueLoan] = useState(false);
  const [leadStatuses, setLeadStatuses] = useState<Audience["leadStatuses"]>([]);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [extraNumbersText, setExtraNumbersText] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [scheduledAt, setScheduledAt] = useState(() => toLocalInput(new Date(Date.now() + 3600_000)));
  const [confirming, setConfirming] = useState(false);

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [params] = useSearchParams();
  const campaignId = params.get("campaignId") ?? "";
  const campaignQuery = useQuery({ ...trpc.omnichannel.broadcasts.campaignPrefill.queryOptions({ campaignId }), enabled: !!campaignId, retry: false });
  const campaign = campaignQuery.data;
  /** The campaign's own approval covers this send, so no second bulk approval is needed. */
  const viaCampaign = !!campaign?.canSend;

  // Fill the wizard from the campaign once it loads (the user can still change anything).
  const prefilled = useRef(false);
  useEffect(() => {
    if (!campaign || prefilled.current) return;
    prefilled.current = true;
    setName(campaign.name);
    if (campaign.messageBody) setBody(campaign.messageBody);
    if (campaign.templateId) setTemplateId(campaign.templateId);
    const a = campaign.audience;
    if (a) {
      setSource(a.source);
      setBranchIds(a.branchIds);
      setCustomerStatuses(a.customerStatuses);
      setCustomerTypes(a.customerTypes);
      setTagIds(a.tagIds);
      setHasOverdueLoan(!!a.hasOverdueLoan);
      setLeadStatuses(a.leadStatuses);
      setServiceIds(a.serviceIds);
      setExtraNumbersText(a.extraNumbers.join("\n"));
    }
  }, [campaign]);

  const branches = useQuery(trpc.branches.options.queryOptions());
  const tags = useQuery(trpc.settings.tagOptions.queryOptions());
  const services = useQuery(trpc.settings.serviceOptions.queryOptions());
  const templates = useQuery(trpc.omnichannel.broadcasts.templateOptions.queryOptions());

  const branchOptions = (branches.data ?? [])
    .filter((b) => allBranches || me?.branchIds.includes(b.id))
    .map((b) => [b.id, b.name] as const);

  const audience: Audience = useMemo(
    () => ({
      source,
      branchIds,
      customerStatuses: source === "CUSTOMERS" ? customerStatuses : [],
      customerTypes: source === "CUSTOMERS" ? customerTypes : [],
      tagIds: source === "CUSTOMERS" ? tagIds : [],
      hasOverdueLoan: source === "CUSTOMERS" && hasOverdueLoan ? true : undefined,
      leadStatuses: source === "LEADS" ? leadStatuses : [],
      serviceIds: source === "LEADS" ? serviceIds : [],
      extraNumbers: extraNumbersText
        .split(/[\n,;\t]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5000),
    }),
    [source, branchIds, customerStatuses, customerTypes, tagIds, hasOverdueLoan, leadStatuses, serviceIds, extraNumbersText],
  );

  const previewKey = useDebounced(JSON.stringify({ audience, body: body || undefined, templateId: templateId || undefined }), 500);
  const preview = useMutation(trpc.omnichannel.broadcasts.preview.mutationOptions());
  const [lastPreview, setLastPreview] = useState<PreviewResult>();
  useEffect(() => {
    const parsed = JSON.parse(previewKey) as { audience: Audience; body?: string; templateId?: string };
    preview.mutate(
      { audience: parsed.audience, body: parsed.body ?? (parsed.templateId ? undefined : PREVIEW_BODY), templateId: parsed.templateId },
      { onSuccess: (r) => setLastPreview(r) },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const create = useMutation(
    trpc.omnichannel.broadcasts.create.mutationOptions({
      onSuccess: async (r) => {
        await queryClient.invalidateQueries(trpc.omnichannel.broadcasts.pathFilter());
        navigate(`../${r.id}`, { relative: "path" });
      },
    }),
  );
  const createErr = formError(create.error);

  const pickTemplate = (id: string) => {
    setTemplateId(id);
    const t = templates.data?.find((x) => x.id === id);
    if (t) setBody(t.body);
  };

  const insertVariable = (v: TemplateVariable) => {
    const el = bodyRef.current;
    const token = `{{${v}}}`;
    if (!el) return setBody((b) => b + token);
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = body.slice(0, start) + token + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const seg = smsSegments(body);
  const p = lastPreview;
  const previewError = preview.error ? formError(preview.error).message : undefined;
  const audienceOk = !!p && p.total > 0;
  const messageOk = body.trim().length > 0;
  const scheduledDate = when === "later" ? new Date(scheduledAt) : undefined;
  const scheduleOk = when === "now" || (scheduledDate && scheduledDate.getTime() > Date.now());
  const needsApproval = !!p?.approvalRequired && !viaCampaign;
  const campaignBlocked = !!campaignId && (campaignQuery.isError || (campaign !== undefined && !campaign.canSend));

  const submit = () =>
    create.mutate({
      name: name.trim(),
      channel: "SMS",
      audience,
      body: body.trim(),
      templateId: templateId || undefined,
      scheduledAt: scheduledDate,
      campaignId: viaCampaign ? campaignId : undefined,
    });

  return (
    <div>
      <Link to=".." relative="path" className="mb-3 inline-flex items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Bulk SMS
      </Link>
      <h2 className="mb-4 text-xl font-semibold text-ink">New bulk SMS</h2>
      {campaignId && (
        <div
          className={cn(
            "mb-4 flex flex-wrap items-center gap-2 rounded-xl border px-4 py-3 text-sm",
            campaignBlocked ? "border-red-100 bg-red-50 text-danger" : "border-[#cfdcec] bg-brand-tint text-navy",
          )}
        >
          <Megaphone className="size-4 shrink-0" aria-hidden />
          {campaignQuery.isPending ? (
            <span>Loading campaign…</span>
          ) : campaignQuery.isError ? (
            <span>{campaignQuery.error.message}</span>
          ) : campaign ? (
            <>
              <span>
                Part of campaign{" "}
                <Link to={`/campaigns/${campaign.id}`} className="font-semibold underline">
                  {campaign.name}
                </Link>
                {campaign.reference && <span className="text-ink-muted"> · {campaign.reference}</span>}
              </span>
              {campaign.canSend ? (
                <span className="text-ink-muted">· approved through the campaign, so no extra approval is needed</span>
              ) : (
                <span className="font-medium">· {campaign.problem}</span>
              )}
            </>
          ) : null}
        </div>
      )}
      <Stepper step={step} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {step === 0 && (
            <Panel>
              <PanelHeader title="Who should receive it?" description="Filters combine: recipients must match all of them. Leave a filter empty to include everyone." />
              <div className="space-y-6 px-5 py-5">
                <Section title="Send to">
                  <div className="inline-flex rounded-lg border border-line p-1">
                    {(["CUSTOMERS", "LEADS"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSource(s)}
                        className={cn("rounded-md px-4 py-1.5 text-sm font-medium", source === s ? "bg-navy text-white" : "text-ink-muted hover:text-ink")}
                      >
                        {s === "CUSTOMERS" ? "Customers" : "Open leads"}
                      </button>
                    ))}
                  </div>
                </Section>

                <Section title="Branches" hint={allBranches ? "Any branch if none is chosen." : "Only your branches can be targeted."}>
                  {branchOptions.length ? <Chips options={branchOptions} value={branchIds} onChange={setBranchIds} /> : <p className="text-sm text-ink-muted">Loading branches…</p>}
                </Section>

                {source === "CUSTOMERS" ? (
                  <>
                    <Section title="Customer status">
                      <Chips options={CUSTOMER_STATUSES} value={customerStatuses} onChange={setCustomerStatuses} />
                    </Section>
                    <Section title="Customer type">
                      <Chips options={CUSTOMER_TYPES} value={customerTypes} onChange={setCustomerTypes} />
                    </Section>
                    {(tags.data?.length ?? 0) > 0 && (
                      <Section title="Tags" hint="Customers with any of these tags.">
                        <Chips options={(tags.data ?? []).map((t) => [t.id, t.name] as const)} value={tagIds} onChange={setTagIds} />
                      </Section>
                    )}
                    <label className="flex items-center gap-2 text-sm text-ink">
                      <input type="checkbox" checked={hasOverdueLoan} onChange={(e) => setHasOverdueLoan(e.target.checked)} className="size-4 accent-navy" />
                      Only customers with an overdue loan (from the LMS)
                    </label>
                  </>
                ) : (
                  <>
                    <Section title="Lead status" hint="Open leads only; converted, lost and disqualified leads are never included.">
                      <Chips options={LEAD_STATUSES} value={leadStatuses} onChange={setLeadStatuses} />
                    </Section>
                    {(services.data?.length ?? 0) > 0 && (
                      <Section title="Service of interest">
                        <Chips options={(services.data ?? []).map((s) => [s.id, s.name] as const)} value={serviceIds} onChange={setServiceIds} />
                      </Section>
                    )}
                  </>
                )}

                <Section title="Extra numbers" hint="Optional. One per line, or paste a column from Excel. Zambian numbers like 0971234567 are fine.">
                  <Textarea value={extraNumbersText} onChange={(e) => setExtraNumbersText(e.target.value)} placeholder={"0971234567\n0961234567"} className="min-h-28 font-mono" />
                </Section>
              </div>
              <div className="flex justify-end border-t border-line px-5 py-3">
                <Button disabled={!audienceOk} onClick={() => setStep(1)}>
                  Next: message
                </Button>
              </div>
            </Panel>
          )}

          {step === 1 && (
            <Panel>
              <PanelHeader title="What should it say?" description="Variables are filled in for each recipient." />
              <div className="space-y-5 px-5 py-5">
                {(templates.data?.length ?? 0) > 0 && (
                  <Field label="Start from a template" htmlFor="template">
                    <Select id="template" value={templateId} onChange={(e) => pickTemplate(e.target.value)}>
                      <option value="">No template — write a message</option>
                      {templates.data?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.category.toLowerCase()})
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Field label="Message" htmlFor="body" required>
                  <Textarea id="body" ref={bodyRef} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-36" placeholder="Dear {{first_name}}, …" />
                </Field>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      title={TEMPLATE_VARIABLES[v]}
                      onClick={() => insertVariable(v)}
                      className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-xs text-ink hover:border-link hover:text-link"
                    >
                      {`{{${v}}}`}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-ink-muted">
                  {seg.characters} characters · {seg.encoding} · {seg.segments} SMS part{seg.segments === 1 ? "" : "s"} per message (before variables are filled in)
                  {seg.encoding === "UCS-2" && " — special characters or emoji make each part shorter (70 characters)."}
                </p>

                {p && p.sample.length > 0 && body.trim() && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-ink">How it will look</p>
                    {p.sample.slice(0, 3).map((s) => (
                      <div key={s.address} className="rounded-xl bg-surface px-4 py-3">
                        <p className="text-xs text-ink-muted">
                          {s.name ?? "Unnamed"} · {s.address}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{s.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-between border-t border-line px-5 py-3">
                <Button variant="secondary" onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button disabled={!messageOk} onClick={() => setStep(2)}>
                  Next: review
                </Button>
              </div>
            </Panel>
          )}

          {step === 2 && p && (
            <Panel>
              <PanelHeader title="Review and send" />
              <div className="space-y-5 px-5 py-5">
                <Field label="Name" htmlFor="name" required hint="For your records, e.g. “November repayment reminder”." error={createErr.fields.name}>
                  <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
                </Field>
                <dl className="grid gap-4 rounded-xl bg-surface p-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-ink-muted">Recipients</dt>
                    <dd className="text-lg font-semibold text-ink">{nf.format(p.total)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Estimated SMS parts</dt>
                    <dd className="text-lg font-semibold text-ink">{nf.format(p.estimatedSegments)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Approval</dt>
                    <dd className="text-lg font-semibold text-ink">{viaCampaign ? "Via campaign" : needsApproval ? "Required" : "Not needed"}</dd>
                  </div>
                </dl>
                <Section title="When">
                  <div className="space-y-2 text-sm">
                    <label className="flex items-center gap-2">
                      <input type="radio" name="when" checked={when === "now"} onChange={() => setWhen("now")} className="accent-navy" />
                      {needsApproval ? "As soon as it's approved" : "Now"}
                    </label>
                    <label className="flex flex-wrap items-center gap-2">
                      <input type="radio" name="when" checked={when === "later"} onChange={() => setWhen("later")} className="accent-navy" />
                      At a set time
                      {when === "later" && <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="w-auto" />}
                    </label>
                    {when === "later" && !scheduleOk && <p className="text-xs text-danger">Choose a time in the future.</p>}
                  </div>
                </Section>
                <div className="rounded-xl border border-line p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Message</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{body}</p>
                </div>
                {viaCampaign && (
                  <p className="flex items-start gap-2 text-sm text-positive">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                    Approved through campaign — no extra approval needed.
                  </p>
                )}
                {needsApproval && (
                  <p className="flex items-start gap-2 text-sm text-[#8a5a0b]">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    This goes to more than {nf.format(p.threshold)} people, so it will wait for approval by someone else with approval rights.
                  </p>
                )}
                <FormErrorNotice message={createErr.fields.name ? undefined : createErr.message} />
              </div>
              <div className="flex justify-between border-t border-line px-5 py-3">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button disabled={name.trim().length < 3 || !scheduleOk || p.total === 0 || campaignBlocked} onClick={() => setConfirming(true)}>
                  {needsApproval ? "Submit for approval" : when === "later" ? "Schedule" : "Send"}
                </Button>
              </div>
            </Panel>
          )}
        </div>

        <AudienceSummary preview={p} loading={preview.isPending} error={previewError} viaCampaign={viaCampaign} />
      </div>

      <Modal
        open={confirming && !!p}
        onClose={() => setConfirming(false)}
        title={needsApproval ? "Submit for approval?" : `Send ${nf.format(p?.total ?? 0)} SMS?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button loading={create.isPending} onClick={submit}>
              {needsApproval ? "Submit" : when === "later" ? "Schedule" : "Send now"}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-ink">
          <p className="flex items-center gap-2">
            <Users className="size-4 text-ink-muted" aria-hidden />
            {nf.format(p?.total ?? 0)} people · about {nf.format(p?.estimatedSegments ?? 0)} SMS parts
          </p>
          <p>
            {needsApproval
              ? "An approver will review it before anything is sent."
              : when === "later" && scheduledDate
                ? `It will start sending at ${formatDateTime(scheduledDate)}.`
                : "Sending starts within a few seconds. You can cancel while it's still sending, but messages already sent can't be recalled."}
          </p>
          {p?.optedOut ? <Badge>{nf.format(p.optedOut)} opted-out numbers left out</Badge> : null}
          <FormErrorNotice message={createErr.message} />
        </div>
      </Modal>
    </div>
  );
}
