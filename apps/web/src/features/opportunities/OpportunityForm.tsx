import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, ErrorNotice, Field, Input, Select, Textarea } from "@/components/ui";
import { toDateInput } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { amountLimitText, ServiceSelect, useServices } from "../leads/lookups";

export interface OpportunityFormValues {
  name: string;
  description: string;
  stage: string;
  estimatedValue: string;
  currency: string;
  probability: string;
  expectedCloseAt: string;
  ownerId: string;
  serviceId: string;
  /** "" for none. On create from a lead, blank means "use the lead's campaign". */
  campaignId: string;
}

export function emptyOpportunityForm(): OpportunityFormValues {
  return { name: "", description: "", stage: "", estimatedValue: "", currency: "", probability: "", expectedCloseAt: "", ownerId: "", serviceId: "", campaignId: "" };
}

export function opportunityToForm(o: {
  name: string;
  description: string | null;
  stage: string;
  estimatedValue: string | null;
  currency: string | null;
  probability: number | null;
  expectedCloseAt: Date | string | null;
  owner: { id: string } | null;
  service: { id: string } | null;
  campaign?: { id: string } | null;
}): OpportunityFormValues {
  return {
    name: o.name,
    description: o.description ?? "",
    stage: o.stage,
    estimatedValue: o.estimatedValue ?? "",
    currency: o.currency ?? "",
    probability: o.probability == null ? "" : String(o.probability),
    expectedCloseAt: toDateInput(o.expectedCloseAt),
    ownerId: o.owner?.id ?? "",
    serviceId: o.service?.id ?? "",
    campaignId: o.campaign?.id ?? "",
  };
}

/** Shared fields for creating and editing an opportunity. Stage is only editable on create. */
export default function OpportunityForm({
  initial,
  mode,
  submitting,
  error,
  onSubmit,
  onCancel,
  children,
  initialService,
  initialCampaign,
  campaignHint,
}: {
  initial: OpportunityFormValues;
  mode: "create" | "edit";
  submitting: boolean;
  error?: string;
  onSubmit: (values: OpportunityFormValues) => void;
  onCancel: () => void;
  /** Extra fields rendered at the top (e.g. the customer/lead picker). */
  children?: React.ReactNode;
  /** The record's current service, so it still shows if it's no longer offered. */
  initialService?: { id: string; name: string } | null;
  /** The record's current campaign, so it still shows if the campaign has since been cancelled. */
  initialCampaign?: { id: string; name: string } | null;
  campaignHint?: string;
}) {
  const trpc = useTRPC();
  const stages = useQuery(trpc.settings.pipelineStages.queryOptions());
  const users = useQuery(trpc.users.options.queryOptions());
  const services = useServices();
  const campaigns = useQuery(trpc.leads.campaignOptions.queryOptions());
  const [values, setValues] = useState(initial);
  const campaignChoices = [
    ...(initialCampaign && !campaigns.data?.some((c) => c.id === initialCampaign.id) ? [{ id: initialCampaign.id, name: initialCampaign.name, reference: null, status: "" }] : []),
    ...(campaigns.data ?? []),
  ];
  const set = (key: keyof OpportunityFormValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit(values);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {children}

      <Field label="Opportunity name" htmlFor="opp-name" required>
        <Input id="opp-name" value={values.name} onChange={set("name")} required minLength={2} maxLength={160} placeholder="e.g. Working capital facility" />
      </Field>

      <Field label="Service" htmlFor="opp-service" hint={selectedServiceHint(services.data, values.serviceId)}>
        <ServiceSelect id="opp-service" value={values.serviceId} onChange={(serviceId) => setValues((v) => ({ ...v, serviceId }))} current={initialService} />
      </Field>

      {(campaignChoices.length > 0 || values.campaignId) && (
        <Field label="Campaign" htmlFor="opp-campaign" hint={campaignHint ?? "Credit this opportunity to a marketing campaign (optional)."}>
          <Select id="opp-campaign" value={values.campaignId} onChange={set("campaignId")}>
            <option value="">No campaign</option>
            {campaignChoices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.reference ? ` (${c.reference})` : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        {mode === "create" && (
          <Field label="Stage" htmlFor="opp-stage">
            <Select id="opp-stage" value={values.stage} onChange={set("stage")}>
              <option value="">{stages.data?.[0] ? `${stages.data[0]} (first stage)` : "First stage"}</option>
              {stages.data?.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Owner" htmlFor="opp-owner" hint={mode === "create" ? "Defaults to you" : undefined}>
          <Select id="opp-owner" value={values.ownerId} onChange={set("ownerId")}>
            <option value="">{mode === "create" ? "Me" : "Unassigned"}</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Estimated value" htmlFor="opp-value" hint="Amount only, e.g. 25000 or 25000.50">
          <Input id="opp-value" inputMode="decimal" value={values.estimatedValue} onChange={set("estimatedValue")} placeholder="0.00" />
        </Field>
        <Field label="Currency" htmlFor="opp-currency" hint="Defaults to the institution's currency">
          <Input id="opp-currency" value={values.currency} onChange={set("currency")} maxLength={3} placeholder="ZMW" className="uppercase" />
        </Field>
        <Field label="Probability (%)" htmlFor="opp-prob">
          <Input id="opp-prob" type="number" min={0} max={100} step={1} value={values.probability} onChange={set("probability")} placeholder="0–100" />
        </Field>
        <Field label="Expected close date" htmlFor="opp-close">
          <Input id="opp-close" type="date" value={values.expectedCloseAt} onChange={set("expectedCloseAt")} />
        </Field>
      </div>

      <Field label="Description" htmlFor="opp-desc">
        <Textarea id="opp-desc" value={values.description} onChange={set("description")} maxLength={2000} />
      </Field>

      <ErrorNotice error={error ? { message: error } : null} />

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={submitting}>
          {mode === "create" ? "Create opportunity" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

/** Converts form strings into mutation input, dropping empty optional fields. */
export function formToInput(values: OpportunityFormValues) {
  return {
    name: values.name,
    description: values.description || undefined,
    stage: values.stage || undefined,
    estimatedValue: values.estimatedValue.replace(/,/g, "") || undefined,
    currency: values.currency || undefined,
    probability: values.probability === "" ? undefined : Number(values.probability),
    expectedCloseAt: values.expectedCloseAt || undefined,
    ownerId: values.ownerId || undefined,
    serviceId: values.serviceId || undefined,
    campaignId: values.campaignId || undefined,
  };
}

function selectedServiceHint(
  services: { id: string; currency: string | null; minAmount: string | null; maxAmount: string | null; minTermMonths: number | null; maxTermMonths: number | null }[] | undefined,
  serviceId: string,
) {
  const s = services?.find((x) => x.id === serviceId);
  const limits = s ? amountLimitText(s) : null;
  return limits ? `Typical amount: ${limits}` : undefined;
}
