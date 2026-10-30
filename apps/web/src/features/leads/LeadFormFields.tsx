import { useQuery } from "@tanstack/react-query";
import { CUSTOMER_TYPES, LEAD_TEMPERATURES, type CustomerType, type LeadTemperature, type ServiceDetails, type ServiceField } from "@mfcrm/contracts";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { amountLimitText, ServiceSelect, termLimitText, useServices } from "./lookups";
import { answersHiddenBySwitch, ServiceFieldsGroup } from "./ServiceFields";

/** Phase 1 — Capture. */
export interface CaptureValues {
  firstName: string;
  lastName: string;
  businessName: string;
  phone: string;
  email: string;
  customerType: CustomerType;
  sourceId: string;
  /** Campaign the lead came from ("" for none). Shown when the source is "Campaign" or one is already linked. */
  campaignId: string;
  serviceId: string;
  temperature: LeadTemperature;
  notes: string;
  /** Answers to the selected service's own questions, keyed by field key. */
  serviceDetails: ServiceDetails;
}

export interface NewLeadValues extends CaptureValues {
  ownerId: string;
  branchId: string;
}

export const emptyLead: NewLeadValues = {
  firstName: "",
  lastName: "",
  businessName: "",
  phone: "",
  email: "",
  customerType: "INDIVIDUAL",
  sourceId: "",
  campaignId: "",
  serviceId: "",
  temperature: "WARM",
  notes: "",
  serviceDetails: {},
  ownerId: "",
  branchId: "",
};

/** The Capture section's fields, shared by "New lead" and editing a lead's Capture phase. */
export function CaptureFields<T extends CaptureValues>({
  values,
  onChange,
  errors,
  currentService,
}: {
  values: T;
  onChange: (patch: Partial<T>) => void;
  errors: Record<string, string>;
  currentService?: { id: string; name: string; description?: string | null; formFields?: ServiceField[] } | null;
}) {
  const trpc = useTRPC();
  const sources = useQuery(trpc.settings.leadSourceOptions.queryOptions());
  const sourceIsCampaign = sources.data?.find((s) => s.id === values.sourceId)?.code === "CAMPAIGN";
  const showCampaign = sourceIsCampaign || !!values.campaignId;
  const campaigns = useQuery({ ...trpc.leads.campaignOptions.queryOptions(), enabled: showCampaign });
  const services = useServices();
  const set = (key: keyof CaptureValues) => (e: { target: { value: string } }) => onChange({ [key]: e.target.value } as Partial<T>);
  const selected = services.data?.find((s) => s.id === values.serviceId);
  const limits = selected ? [amountLimitText(selected), termLimitText(selected)].filter(Boolean).join(" · ") : "";
  // A deactivated current service isn't in the options list, so fall back to the lead's own copy.
  const fieldsFor = (serviceId: string): ServiceField[] =>
    services.data?.find((s) => s.id === serviceId)?.formFields ?? (currentService?.id === serviceId ? (currentService.formFields ?? []) : []);
  const fields = fieldsFor(values.serviceId);
  const description = selected?.description ?? (currentService?.id === values.serviceId ? currentService.description : null);
  const hidden =
    currentService && values.serviceId && values.serviceId !== currentService.id
      ? answersHiddenBySwitch(fieldsFor(currentService.id), fields, values.serviceDetails)
      : [];
  const setDetail = (key: string, value: ServiceDetails[string]) =>
    onChange({ serviceDetails: { ...values.serviceDetails, [key]: value } } as Partial<T>);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Lead type" htmlFor="lead-type" className="sm:col-span-2">
        <div id="lead-type" className="flex gap-2">
          {CUSTOMER_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onChange({ customerType: t } as Partial<T>)}
              aria-pressed={values.customerType === t}
              className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                values.customerType === t ? "border-navy bg-brand-tint text-navy" : "border-line bg-white text-ink-muted hover:bg-surface"
              }`}
            >
              {t === "INDIVIDUAL" ? "Individual" : "Business"}
            </button>
          ))}
        </div>
      </Field>

      {values.customerType === "BUSINESS" && (
        <Field label="Business name" htmlFor="businessName" required error={errors.businessName} className="sm:col-span-2">
          <Input id="businessName" value={values.businessName} onChange={set("businessName")} required />
        </Field>
      )}
      <Field label={values.customerType === "BUSINESS" ? "Contact first name" : "First name"} htmlFor="firstName" required error={errors.firstName}>
        <Input id="firstName" value={values.firstName} onChange={set("firstName")} required autoComplete="off" />
      </Field>
      <Field label={values.customerType === "BUSINESS" ? "Contact last name" : "Last name"} htmlFor="lastName" required error={errors.lastName}>
        <Input id="lastName" value={values.lastName} onChange={set("lastName")} required autoComplete="off" />
      </Field>
      <Field label="Phone" htmlFor="phone" required error={errors.phone} hint="e.g. 0977 123 456">
        <Input id="phone" type="tel" value={values.phone} onChange={set("phone")} required autoComplete="off" />
      </Field>
      <Field label="Email" htmlFor="email" error={errors.email}>
        <Input id="email" type="email" value={values.email} onChange={set("email")} autoComplete="off" />
      </Field>

      <Field label="Service wanted" htmlFor="serviceId" required error={errors.serviceId} hint={limits || undefined} className="sm:col-span-2">
        <ServiceSelect id="serviceId" value={values.serviceId} onChange={(serviceId) => onChange({ serviceId } as Partial<T>)} current={currentService} required />
        {description && <p className="mt-1.5 text-sm text-ink-muted">{description}</p>}
      </Field>

      {hidden.length > 0 && (
        <p role="status" className="rounded-lg border border-[#f6dfb9] bg-[#fdf8ef] px-3 py-2 text-sm text-ink sm:col-span-2">
          Switching service hides these answers: {hidden.join(", ")}. They're kept, and come back if you switch back.
        </p>
      )}

      <ServiceFieldsGroup fields={fields} details={values.serviceDetails} phase="CAPTURE" onChange={setDetail} serverErrors={errors} />

      <Field label="How they found us" htmlFor="sourceId" required error={errors.sourceId}>
        <Select id="sourceId" value={values.sourceId} onChange={set("sourceId")} required>
          <option value="">Choose a source</option>
          {sources.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      {showCampaign && (
        <Field
          label="Campaign"
          htmlFor="campaignId"
          error={errors.campaignId}
          hint={sourceIsCampaign ? "Which campaign brought them in. Leave blank to link automatically if they received a campaign SMS." : "The campaign this lead is credited to."}
        >
          <Select id="campaignId" value={values.campaignId} onChange={set("campaignId")}>
            <option value="">{campaigns.isPending ? "Loading campaigns…" : "No campaign"}</option>
            {campaigns.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.reference ? ` (${c.reference})` : ""}
                {c.status === "COMPLETED" ? " · ended" : c.status === "PAUSED" ? " · paused" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Temperature" htmlFor="temperature" hint="How likely they are to go ahead">
        <Select id="temperature" value={values.temperature} onChange={(e) => onChange({ temperature: e.target.value as LeadTemperature } as Partial<T>)}>
          {LEAD_TEMPERATURES.map((t) => (
            <option key={t} value={t}>
              {humanize(t)}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Notes" htmlFor="notes" className="sm:col-span-2" error={errors.notes} hint="Anything the next person should know, including how consent to contact was given.">
        <Textarea id="notes" value={values.notes} onChange={set("notes")} />
      </Field>
    </div>
  );
}

/** Owner and branch pickers, only shown when creating a lead. */
export function AssignmentFields({
  values,
  onChange,
  errors,
}: {
  values: NewLeadValues;
  onChange: (patch: Partial<NewLeadValues>) => void;
  errors: Record<string, string>;
}) {
  const trpc = useTRPC();
  const users = useQuery(trpc.users.options.queryOptions());
  const branches = useQuery(trpc.branches.options.queryOptions());
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Owner" htmlFor="ownerId" hint="Defaults to you">
        <Select id="ownerId" value={values.ownerId} onChange={(e) => onChange({ ownerId: e.target.value })}>
          <option value="">Me</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Branch" htmlFor="branchId" hint="Defaults to your branch" error={errors.branchId}>
        <Select id="branchId" value={values.branchId} onChange={(e) => onChange({ branchId: e.target.value })}>
          <option value="">My branch</option>
          {branches.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
