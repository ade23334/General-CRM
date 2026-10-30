// The five-phase lead journey: a stepper and one section card per phase.
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronUp, Lock, Pencil, Undo2 } from "lucide-react";
import { FIRST_CONTACT_CHANNELS, type FirstContactChannel, type LeadJourneyPhase, type ServiceDetails, visibleFields } from "@mfcrm/contracts";
import type { AppRouter } from "@mfcrm/api/router";
import { Badge, Button, DetailList, ErrorNotice, Field, Input, Modal, Panel, Select, Textarea } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney, humanize, toDateInput } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/lib/trpc";
import { fieldErrors, formError } from "../customers/shared";
import { CaptureFields, type CaptureValues } from "./LeadFormFields";
import { amountLimitText, termLimitText, useLookup, useServices } from "./lookups";
import { hasFieldErrors, phaseDetails, ServiceFieldsGroup, serviceSummaryItems } from "./ServiceFields";

export type LeadData = inferRouterOutputs<AppRouter>["leads"]["get"];
type JourneyStep = LeadData["journey"][number];

const channelLabel: Record<FirstContactChannel, string> = {
  CALL: "Phone call",
  MEETING: "Meeting",
  FIELD_VISIT: "Field visit",
  BRANCH_VISIT: "Branch visit",
  EMAIL: "Email",
  OTHER: "Other",
};

/** "2026-10-30T14:30" in the browser's local time, for <input type="datetime-local">. */
function toDateTimeInput(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = new Date(d);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function useInvalidateLead() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(trpc.leads.pathFilter());
}

/* ---------------------------------------------------------------- Stepper */

export function JourneyStepper({ journey }: { journey: LeadData["journey"] }) {
  return (
    <Panel className="px-5 py-4">
      <ol className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-0">
        {journey.map((step, i) => (
          <li key={step.phase} className="flex items-center gap-3 sm:flex-1 sm:flex-col sm:items-center sm:gap-2 sm:text-center">
            <div className="flex items-center sm:w-full">
              <span className={cn("hidden h-0.5 flex-1 sm:block", i === 0 ? "invisible" : step.state === "upcoming" ? "bg-line" : "bg-navy")} />
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold",
                  step.state === "done" && "bg-navy text-white",
                  step.state === "current" && "bg-white text-navy ring-2 ring-navy",
                  step.state === "upcoming" && "bg-surface text-ink-muted ring-1 ring-line",
                )}
                aria-hidden
              >
                {step.state === "done" ? <Check className="size-4" /> : i + 1}
              </span>
              <span
                className={cn(
                  "hidden h-0.5 flex-1 sm:block",
                  i === journey.length - 1 ? "invisible" : journey[i + 1]?.state === "upcoming" ? "bg-line" : "bg-navy",
                )}
              />
            </div>
            <div>
              <p className={cn("text-sm font-medium", step.state === "upcoming" ? "text-ink-muted" : "text-ink")}>{step.label}</p>
              <p className="text-xs text-ink-muted">
                {step.state === "done" ? "Done" : step.state === "current" ? "In progress" : "Not started"}
                <span className="sr-only"> — phase {i + 1} of {journey.length}</span>
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Phase cards */

export function JourneySections({ lead, canManage }: { lead: LeadData; canManage: boolean }) {
  const open = lead.status !== "CONVERTED" && lead.status !== "LOST" && lead.status !== "DISQUALIFIED";
  return (
    <div className="space-y-4">
      {lead.journey.map((step, i) => (
        <PhaseCard key={step.phase} step={step} index={i} lead={lead} editable={canManage && open} />
      ))}
    </div>
  );
}

function PhaseCard({ step, index, lead, editable }: { step: JourneyStep; index: number; lead: LeadData; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const isCurrent = step.state === "current" && lead.status !== "CONVERTED";
  const showForm = editable && (isCurrent || editing);

  return (
    <Panel className={cn(isCurrent && "ring-2 ring-navy/15")}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Phase {index + 1} of 5</p>
          <h2 className="mt-0.5 flex items-center gap-2 text-base font-semibold text-ink">
            {step.label}
            {step.state === "done" && <Badge tone="green">Done</Badge>}
            {isCurrent && <Badge tone="blue">Current phase</Badge>}
            {step.state === "upcoming" && (
              <Badge>
                <Lock className="mr-1 size-3" aria-hidden /> Locked
              </Badge>
            )}
          </h2>
          <p className="mt-0.5 text-sm text-ink-muted">{step.description}</p>
        </div>
        {step.state === "done" && !isCurrent && (
          <div className="flex gap-2">
            {editable && step.phase !== "QUALIFICATION" && step.phase !== "CONVERSION" && !editing && (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                <Pencil className="size-3.5" aria-hidden /> Edit
              </Button>
            )}
            {!editing && (
              <Button variant="ghost" size="sm" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
                {expanded ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
                {expanded ? "Hide" : "Details"}
              </Button>
            )}
          </div>
        )}
      </div>

      {step.state === "upcoming" ? (
        <LockedBody step={step} />
      ) : showForm ? (
        <ActiveBody step={step} lead={lead} isCurrent={isCurrent} onDone={() => setEditing(false)} />
      ) : (
        (isCurrent || expanded || lead.status === "CONVERTED") && (
          <div className="space-y-4 p-5">
            <PhaseSummary phase={step.phase} lead={lead} />
            {step.phase === "QUALIFICATION" && <ServiceRequirementsView lead={lead} editable={false} />}
            <ChecklistView step={step} leadId={lead.id} editable={false} />
          </div>
        )
      )}
    </Panel>
  );
}

function LockedBody({ step }: { step: JourneyStep }) {
  const needs = [...new Set(step.blockers)];
  return (
    <div className="px-5 py-4 text-sm text-ink-muted">
      {needs.length > 0 ? (
        <>
          <p>This phase will need:</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {needs.map((b) => (
              <li key={b}>{b.replace(/^Tick “(.*)”$/, "$1")}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>Unlocks when the previous phase is complete.</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Editable body */

function ActiveBody({ step, lead, isCurrent, onDone }: { step: JourneyStep; lead: LeadData; isCurrent: boolean; onDone: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const [goingBack, setGoingBack] = useState(false);
  const next = lead.journey[lead.journey.findIndex((s) => s.phase === step.phase) + 1];
  const prev = lead.journey[lead.journey.findIndex((s) => s.phase === step.phase) - 1];

  const advance = useMutation(trpc.leads.advancePhase.mutationOptions({ onSuccess: invalidate }));

  // Section forms expose their save function so "Move to next phase" can save unsaved changes first.
  const saverRef = useRef<(() => Promise<unknown>) | null>(null);
  const [dirty, setDirty] = useState(false);
  const register: Register = { saverRef, onDirtyChange: setDirty };

  async function moveOn() {
    try {
      if (dirty && saverRef.current) await saverRef.current();
    } catch {
      return; // the form shows its own validation errors
    }
    advance.mutate({ id: lead.id });
  }

  const form = (() => {
    switch (step.phase) {
      case "CAPTURE":
        return <CaptureForm lead={lead} register={register} onSaved={isCurrent ? undefined : onDone} />;
      case "FIRST_CONTACT":
        return <FirstContactForm lead={lead} register={register} onSaved={isCurrent ? undefined : onDone} />;
      case "NEEDS_ASSESSMENT":
        return <NeedsAssessmentForm lead={lead} register={register} onSaved={isCurrent ? undefined : onDone} />;
      case "QUALIFICATION":
        return (
          <div className="space-y-4">
            <p className="text-sm text-ink-muted">Check the prospect against the eligibility criteria and see their KYC documents in person.</p>
            <ServiceRequirementsView lead={lead} editable />
          </div>
        );
      case "CONVERSION":
        return <ConversionSummary lead={lead} />;
    }
  })();

  const blocked = step.blockers.length > 0;

  return (
    <div className="space-y-5 p-5">
      {form}
      <ChecklistView step={step} leadId={lead.id} editable />

      {isCurrent && (
        <>
          {blocked && <BlockerList blockers={step.blockers} />}
          <ErrorNotice error={formError(advance.error)} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            {prev ? (
              <Button variant="ghost" size="sm" onClick={() => setGoingBack(true)}>
                <Undo2 className="size-4" aria-hidden /> Back to {prev.label}
              </Button>
            ) : (
              <span />
            )}
            {step.phase === "CONVERSION" ? (
              <ConvertAction lead={lead} blocked={blocked} />
            ) : (
              next && (
                <Button onClick={moveOn} loading={advance.isPending} disabled={blocked && !dirty}>
                  {dirty ? "Save and move" : "Move"} to {next.label} <ArrowRight className="size-4" aria-hidden />
                </Button>
              )
            )}
          </div>
        </>
      )}
      {!isCurrent && (
        <div className="flex justify-end border-t border-line pt-4">
          <Button variant="secondary" onClick={onDone}>
            Done editing
          </Button>
        </div>
      )}
      {goingBack && prev && <GoBackModal leadId={lead.id} to={prev.label} onClose={() => setGoingBack(false)} />}
    </div>
  );
}

function BlockerList({ blockers }: { blockers: string[] }) {
  return (
    <div className="rounded-lg border border-[#f6dfb9] bg-[#fdf8ef] px-4 py-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-[#8a5a0b]">
        <AlertTriangle className="size-4" aria-hidden /> Before moving on
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink">
        {blockers.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </div>
  );
}

type Register = { saverRef: MutableRefObject<(() => Promise<unknown>) | null>; onDirtyChange: (dirty: boolean) => void };

/** Shared save bar for a section form. */
function SaveBar({ dirty, saving, onSave, error }: { dirty: boolean; saving: boolean; onSave: () => void; error: unknown }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <ErrorNotice error={formError(error as never)} className="mr-auto" />
      {dirty && <span className="text-xs text-ink-muted">Unsaved changes</span>}
      <Button variant="secondary" onClick={onSave} loading={saving} disabled={!dirty}>
        Save
      </Button>
    </div>
  );
}

function useSection<T>(initial: T, register: Register, save: (values: T) => Promise<unknown>) {
  const [values, setValues] = useState(initial);
  const [baseline, setBaseline] = useState(initial);
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  const doSave = async () => {
    await save(values);
    setBaseline(values);
  };
  // The parent always calls the latest values; it only re-renders when "dirty" flips.
  register.saverRef.current = doSave;
  const { onDirtyChange } = register;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  return { values, patch: (p: Partial<T>) => setValues((v) => ({ ...v, ...p })), dirty, doSave };
}

function CaptureForm({ lead, register, onSaved }: { lead: LeadData; register: Register; onSaved?: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const update = useMutation(trpc.leads.updateCapture.mutationOptions({ onSuccess: invalidate }));
  const services = useServices();
  const fieldsFor = (serviceId: string) =>
    services.data?.find((sv) => sv.id === serviceId)?.formFields ?? (lead.service?.id === serviceId ? lead.service.formFields : []);
  const { values, patch, dirty, doSave } = useSection<CaptureValues>(
    {
      firstName: lead.firstName,
      lastName: lead.lastName,
      businessName: lead.businessName ?? "",
      phone: lead.phone,
      email: lead.email ?? "",
      customerType: lead.customerType,
      sourceId: lead.source?.id ?? "",
      campaignId: lead.campaign?.id ?? "",
      serviceId: lead.service?.id ?? "",
      temperature: lead.temperature,
      notes: lead.notes ?? "",
      serviceDetails: lead.serviceDetails,
    },
    register,
    (v) => {
      const fields = fieldsFor(v.serviceId);
      // Inline errors are already showing; don't send values the server would reject.
      if (hasFieldErrors(fields, v.serviceDetails, "CAPTURE")) return Promise.reject(new Error("Fix the highlighted fields"));
      return update.mutateAsync({ id: lead.id, ...v, serviceDetails: phaseDetails(fields, v.serviceDetails, "CAPTURE") });
    },
  );
  return (
    <div className="space-y-4">
      <CaptureFields values={values} onChange={patch} errors={fieldErrors(update.error)} currentService={lead.service} />
      <SaveBar dirty={dirty} saving={update.isPending} error={update.error} onSave={() => void doSave().then(() => onSaved?.(), () => undefined)} />
    </div>
  );
}

function FirstContactForm({ lead, register, onSaved }: { lead: LeadData; register: Register; onSaved?: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const update = useMutation(trpc.leads.updateFirstContact.mutationOptions({ onSuccess: invalidate }));
  const { values, patch, dirty, doSave } = useSection(
    {
      firstContactAt: toDateTimeInput(lead.firstContactAt),
      firstContactChannel: (lead.firstContactChannel ?? "") as FirstContactChannel | "",
      firstContactOutcome: lead.firstContactOutcome ?? "",
      nextFollowUpAt: toDateInput(lead.nextFollowUpAt),
    },
    register,
    (v) =>
      update.mutateAsync({
        id: lead.id,
        firstContactAt: v.firstContactAt ? new Date(v.firstContactAt) : "",
        firstContactChannel: v.firstContactChannel,
        firstContactOutcome: v.firstContactOutcome,
        nextFollowUpAt: v.nextFollowUpAt,
      }),
  );
  const errors = fieldErrors(update.error);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="When" htmlFor="fc-at" required error={errors.firstContactAt}>
          <Input
            id="fc-at"
            type="datetime-local"
            value={values.firstContactAt}
            max={toDateTimeInput(new Date())}
            onChange={(e) => patch({ firstContactAt: e.target.value })}
          />
        </Field>
        <Field label="How" htmlFor="fc-channel" required error={errors.firstContactChannel}>
          <Select id="fc-channel" value={values.firstContactChannel} onChange={(e) => patch({ firstContactChannel: e.target.value as FirstContactChannel })}>
            <option value="">Choose…</option>
            {FIRST_CONTACT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {channelLabel[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Outcome" htmlFor="fc-outcome" required error={errors.firstContactOutcome} className="sm:col-span-2" hint="What was discussed and agreed">
          <Textarea id="fc-outcome" value={values.firstContactOutcome} onChange={(e) => patch({ firstContactOutcome: e.target.value })} className="min-h-20" />
        </Field>
        <Field label="Next follow-up" htmlFor="fc-next" error={errors.nextFollowUpAt} hint="Creates a follow-up call task for the lead owner, due 09:00 that day.">
          <Input id="fc-next" type="date" value={values.nextFollowUpAt} onChange={(e) => patch({ nextFollowUpAt: e.target.value })} />
        </Field>
      </div>
      <SaveBar dirty={dirty} saving={update.isPending} error={update.error} onSave={() => void doSave().then(() => onSaved?.(), () => undefined)} />
    </div>
  );
}

function NeedsAssessmentForm({ lead, register, onSaved }: { lead: LeadData; register: Register; onSaved?: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const purposes = useLookup("LOAN_PURPOSE");
  const update = useMutation(trpc.leads.updateNeedsAssessment.mutationOptions({ onSuccess: invalidate }));
  const s = lead.service;
  const fields = s?.formFields ?? [];
  const { values, patch, dirty, doSave } = useSection(
    {
      serviceDetails: lead.serviceDetails as ServiceDetails,
      estimatedAmount: lead.estimatedAmount ?? "",
      currency: lead.currency ?? s?.currency ?? "ZMW",
      requestedTermMonths: lead.requestedTermMonths ? String(lead.requestedTermMonths) : "",
      loanPurposeId: lead.loanPurpose?.id ?? "",
      monthlyIncome: lead.monthlyIncome ?? "",
      hasExistingLoans: lead.hasExistingLoans === null ? "" : lead.hasExistingLoans ? "yes" : "no",
      existingLoansNotes: lead.existingLoansNotes ?? "",
    },
    register,
    (v) => {
      if (hasFieldErrors(fields, v.serviceDetails, "NEEDS_ASSESSMENT")) return Promise.reject(new Error("Fix the highlighted fields"));
      return update.mutateAsync({
        id: lead.id,
        serviceDetails: phaseDetails(fields, v.serviceDetails, "NEEDS_ASSESSMENT"),
        estimatedAmount: v.estimatedAmount,
        currency: v.currency,
        requestedTermMonths: v.requestedTermMonths ? Number(v.requestedTermMonths) : null,
        loanPurposeId: v.loanPurposeId,
        monthlyIncome: v.monthlyIncome,
        hasExistingLoans: v.hasExistingLoans === "" ? null : v.hasExistingLoans === "yes",
        existingLoansNotes: v.existingLoansNotes,
      });
    },
  );
  const setDetail = (key: string, value: ServiceDetails[string]) => patch({ serviceDetails: { ...values.serviceDetails, [key]: value } });
  const errors = fieldErrors(update.error);

  // Inline checks against the service's limits; the server enforces the same rules.
  const amount = Number(values.estimatedAmount);
  const term = Number(values.requestedTermMonths);
  let amountHint = s ? amountLimitText(s) : null;
  let amountError = errors.estimatedAmount;
  if (s && values.estimatedAmount && !Number.isNaN(amount)) {
    if (s.minAmount && amount < Number(s.minAmount)) amountError = `Below the minimum for ${s.name}`;
    if (s.maxAmount && amount > Number(s.maxAmount)) amountError = `Above the maximum for ${s.name}`;
  }
  let termError = errors.requestedTermMonths;
  if (s && values.requestedTermMonths && !Number.isNaN(term)) {
    if (s.minTermMonths && term < s.minTermMonths) termError = `At least ${s.minTermMonths} months for ${s.name}`;
    if (s.maxTermMonths && term > s.maxTermMonths) termError = `At most ${s.maxTermMonths} months for ${s.name}`;
  }
  if (amountHint) amountHint = `${s!.name}: ${amountHint}`;
  const termHint = s && termLimitText(s) ? `${s.name}: ${termLimitText(s)}` : undefined;
  const isLoan = s?.category === "LOAN";
  const purposeMissing = lead.loanPurpose && !purposes.data?.some((p) => p.id === lead.loanPurpose!.id);

  // Loans ask amount, term, purpose and income; savings only the deposit amount; other services none.
  const category = s?.category ?? "LOAN";
  const isSavings = category === "SAVINGS";
  const showAmount = isLoan || isSavings;
  const amountField = (
    <Field label={isSavings ? "Deposit amount" : "Amount requested"} htmlFor="na-amount" required error={amountError} hint={amountHint ?? undefined}>
      <div className="flex gap-2">
        <Input
          id="na-amount"
          inputMode="decimal"
          placeholder="0.00"
          value={values.estimatedAmount}
          onChange={(e) => patch({ estimatedAmount: e.target.value })}
          className="flex-1"
        />
        <Input aria-label="Currency" value={values.currency} onChange={(e) => patch({ currency: e.target.value.toUpperCase() })} maxLength={3} className="w-20 uppercase" />
      </div>
    </Field>
  );
  const serviceQuestions = visibleFields(fields, values.serviceDetails, "NEEDS_ASSESSMENT").length;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {showAmount && amountField}
        {isLoan && (
          <>
            <Field label="Term (months)" htmlFor="na-term" required error={termError} hint={termHint}>
              <Input
                id="na-term"
                type="number"
                min={1}
                max={600}
                inputMode="numeric"
                value={values.requestedTermMonths}
                onChange={(e) => patch({ requestedTermMonths: e.target.value })}
              />
            </Field>
            <Field label="Loan purpose" htmlFor="na-purpose" required error={errors.loanPurposeId}>
              <Select id="na-purpose" value={values.loanPurposeId} onChange={(e) => patch({ loanPurposeId: e.target.value })} disabled={purposes.isPending}>
                <option value="">Choose a purpose</option>
                {purposeMissing && <option value={lead.loanPurpose!.id}>{lead.loanPurpose!.label} (no longer listed)</option>}
                {purposes.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Monthly income or turnover" htmlFor="na-income" required error={errors.monthlyIncome} hint="Net monthly income, or average monthly business turnover">
              <Input id="na-income" inputMode="decimal" placeholder="0.00" value={values.monthlyIncome} onChange={(e) => patch({ monthlyIncome: e.target.value })} />
            </Field>
            <Field label="Existing loans elsewhere?" htmlFor="na-existing">
              <Select id="na-existing" value={values.hasExistingLoans} onChange={(e) => patch({ hasExistingLoans: e.target.value })}>
                <option value="">Not asked yet</option>
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </Select>
            </Field>
            {values.hasExistingLoans === "yes" && (
              <Field label="Existing loan details" htmlFor="na-existing-notes" hint="Lender, balance and monthly repayment" error={errors.existingLoansNotes}>
                <Input id="na-existing-notes" value={values.existingLoansNotes} onChange={(e) => patch({ existingLoansNotes: e.target.value })} />
              </Field>
            )}
          </>
        )}
        <ServiceFieldsGroup
          fields={fields}
          details={values.serviceDetails}
          phase="NEEDS_ASSESSMENT"
          onChange={setDetail}
          serverErrors={errors}
          currency={values.currency || "ZMW"}
          idPrefix="na-svc"
        />
      </div>
      {!showAmount && serviceQuestions === 0 && (
        <p className="text-sm text-ink-muted">{s ? `${s.name} has no assessment questions.` : "Choose a service in Capture first."} Use the checklist below.</p>
      )}
      <SaveBar dirty={dirty} saving={update.isPending} error={update.error} onSave={() => void doSave().then(() => onSaved?.(), () => undefined)} />
    </div>
  );
}

/* ---------------------------------------------------------------- Service requirements */

function ServiceRequirementsView({ lead, editable }: { lead: LeadData; editable: boolean }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const toggle = useMutation(trpc.leads.setServiceRequirement.mutationOptions({ onSuccess: invalidate }));
  if (!lead.service || lead.serviceRequirements.length === 0) return null;
  return (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Documents and requirements for {lead.service.name}</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {lead.serviceRequirements.map((req) => (
          <li key={req.id} className="flex items-start gap-3 px-3 py-2.5">
            <input
              type="checkbox"
              id={`req-${req.id}`}
              checked={req.done}
              disabled={!editable || toggle.isPending}
              onChange={(e) => toggle.mutate({ id: lead.id, requirementId: req.id, done: e.target.checked })}
              className="mt-0.5 size-4 shrink-0 accent-navy"
            />
            <label htmlFor={`req-${req.id}`} className="min-w-0 flex-1 text-sm">
              <span className={cn("text-ink", req.done && "text-ink-muted")}>{req.label}</span>
              {req.required && !req.done && (
                <Badge tone="amber" className="ml-2">
                  Required
                </Badge>
              )}
              {!req.required && !req.done && <span className="ml-2 text-xs text-ink-muted">Optional</span>}
              {req.done && req.doneAt && (
                <span className="mt-0.5 block text-xs text-ink-muted">
                  {req.doneBy} · {formatDateTime(req.doneAt)}
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
      <ErrorNotice error={formError(toggle.error)} className="mt-2" />
    </div>
  );
}

/* ---------------------------------------------------------------- Checklist */

function ChecklistView({ step, leadId, editable }: { step: JourneyStep; leadId: string; editable: boolean }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const toggle = useMutation(trpc.leads.setChecklistItem.mutationOptions({ onSuccess: invalidate }));
  if (step.checklist.length === 0) return null;

  return (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Checklist</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {step.checklist.map((item) => (
          <li key={item.id} className="flex items-start gap-3 px-3 py-2.5">
            <input
              type="checkbox"
              id={`chk-${item.id}`}
              checked={item.done}
              disabled={!editable || toggle.isPending}
              onChange={(e) => toggle.mutate({ id: leadId, itemId: item.id, done: e.target.checked })}
              className="mt-0.5 size-4 shrink-0 accent-navy"
            />
            <label htmlFor={`chk-${item.id}`} className="min-w-0 flex-1 text-sm">
              <span className={cn("text-ink", item.done && "text-ink-muted")}>{item.label}</span>
              {item.required && !item.done && (
                <Badge tone="amber" className="ml-2">
                  Required
                </Badge>
              )}
              {item.done && item.doneAt && (
                <span className="mt-0.5 block text-xs text-ink-muted">
                  {item.doneBy} · {formatDateTime(item.doneAt)}
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
      <ErrorNotice error={formError(toggle.error)} className="mt-2" />
    </div>
  );
}

/* ---------------------------------------------------------------- Read-only summaries */

function PhaseSummary({ phase, lead }: { phase: LeadJourneyPhase; lead: LeadData }) {
  const items: { label: string; value: ReactNode }[] = (() => {
    switch (phase) {
      case "CAPTURE":
        return [
          { label: "Type", value: lead.customerType === "BUSINESS" ? "Business" : "Individual" },
          ...(lead.businessName ? [{ label: "Contact person", value: `${lead.firstName} ${lead.lastName}` }] : []),
          { label: "Phone", value: <a href={`tel:${lead.phone}`} className="text-link hover:underline">{lead.phone}</a> },
          { label: "Email", value: lead.email ? <a href={`mailto:${lead.email}`} className="text-link hover:underline">{lead.email}</a> : null },
          { label: "Service wanted", value: lead.service?.name ?? lead.interestedProduct },
          { label: "Source", value: lead.source?.name },
          ...(lead.campaign
            ? [
                {
                  label: "Campaign",
                  value: (
                    <Link to={`/campaigns/${lead.campaign.id}`} className="text-link hover:underline">
                      {lead.campaign.name}
                    </Link>
                  ),
                },
              ]
            : []),
          { label: "Temperature", value: humanize(lead.temperature) },
          ...serviceSummaryItems(lead.service?.formFields ?? [], lead.serviceDetails, "CAPTURE", lead.currency ?? "ZMW"),
          { label: "Notes", value: lead.notes ? <span className="whitespace-pre-wrap">{lead.notes}</span> : null },
        ];
      case "FIRST_CONTACT":
        return [
          { label: "When", value: lead.firstContactAt ? formatDateTime(lead.firstContactAt) : null },
          { label: "How", value: lead.firstContactChannel ? (channelLabel[lead.firstContactChannel as FirstContactChannel] ?? humanize(lead.firstContactChannel)) : null },
          { label: "Outcome", value: lead.firstContactOutcome ? <span className="whitespace-pre-wrap">{lead.firstContactOutcome}</span> : null },
          { label: "Next follow-up", value: lead.nextFollowUpAt ? formatDate(lead.nextFollowUpAt) : null },
        ];
      case "NEEDS_ASSESSMENT":
        return dealItems(lead);
      default:
        return [];
    }
  })();
  return items.length > 0 ? <DetailList items={items} /> : null;
}

function dealItems(lead: LeadData) {
  const category = lead.service?.category ?? "LOAN";
  const currency = lead.currency ?? "ZMW";
  const amount = lead.estimatedAmount ? formatMoney(lead.estimatedAmount, currency) : null;
  const generic =
    category === "LOAN"
      ? [
          { label: "Amount", value: amount },
          { label: "Term", value: lead.requestedTermMonths ? `${lead.requestedTermMonths} months` : null },
          { label: "Purpose", value: lead.loanPurpose?.label },
          { label: "Monthly income", value: lead.monthlyIncome ? formatMoney(lead.monthlyIncome, currency) : null },
          {
            label: "Existing loans",
            value: lead.hasExistingLoans === null ? null : lead.hasExistingLoans ? `Yes${lead.existingLoansNotes ? ` — ${lead.existingLoansNotes}` : ""}` : "No",
          },
        ]
      : category === "SAVINGS"
        ? [{ label: "Deposit amount", value: amount }]
        : [];
  return [
    { label: "Service", value: lead.service?.name },
    ...generic,
    ...serviceSummaryItems(lead.service?.formFields ?? [], lead.serviceDetails, "NEEDS_ASSESSMENT", currency),
  ];
}

function ConversionSummary({ lead }: { lead: LeadData }) {
  return (
    <div className="rounded-lg bg-surface p-4">
      <p className="mb-3 text-sm font-medium text-ink">Deal summary</p>
      <DetailList items={dealItems(lead)} />
    </div>
  );
}

/* ---------------------------------------------------------------- Actions */

function ConvertAction({ lead, blocked }: { lead: LeadData; blocked: boolean }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [withOpportunity, setWithOpportunity] = useState(true);
  const convert = useMutation(
    trpc.leads.convert.mutationOptions({
      onSuccess: async ({ customerId }) => {
        await Promise.all([
          queryClient.invalidateQueries(trpc.leads.pathFilter()),
          queryClient.invalidateQueries(trpc.customers.pathFilter()),
          queryClient.invalidateQueries(trpc.opportunities.pathFilter()),
        ]);
        navigate(`/customers/${customerId}`);
      },
    }),
  );
  return (
    <div className="flex flex-col items-end gap-2">
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={withOpportunity} onChange={(e) => setWithOpportunity(e.target.checked)} className="size-4 accent-navy" />
        Also create an opportunity{lead.service ? ` for ${lead.service.name}` : ""}
      </label>
      <ErrorNotice error={formError(convert.error)} />
      <Button onClick={() => convert.mutate({ id: lead.id, createOpportunity: withOpportunity })} loading={convert.isPending} disabled={blocked}>
        Convert to customer <ArrowRight className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

function GoBackModal({ leadId, to, onClose }: { leadId: string; to: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLead();
  const [reason, setReason] = useState("");
  const back = useMutation(
    trpc.leads.goBackPhase.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Back to ${to}`}
      description="Checklist ticks and saved details are kept. The reason is recorded in the audit log."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={back.isPending} disabled={reason.trim().length < 3} onClick={() => back.mutate({ id: leadId, reason })}>
            Go back
          </Button>
        </>
      }
    >
      <Field label="Why are you going back?" htmlFor="back-reason" required error={fieldErrors(back.error).reason}>
        <Textarea id="back-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-20" />
      </Field>
      <ErrorNotice error={formError(back.error)} className="mt-3" />
    </Modal>
  );
}
