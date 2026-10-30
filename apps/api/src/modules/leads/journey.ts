import type { Prisma, Service } from "@prisma/client";
import {
  applicableRequirements,
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  missingServiceFields,
  parseServiceFields,
  parseServiceRequirements,
  validateFieldValue,
  visibleFields,
  type JourneyChecklists,
  type LeadJourneyPhase,
  type ServiceDetails,
  type ServiceField,
  type ServiceFieldPhase,
} from "@mfcrm/contracts";

/** Per-lead checklist progress as stored in Lead.journeyChecklist. */
export type ChecklistProgress = Record<string, { doneAt: string; doneById: string }>;

export function readProgress(value: Prisma.JsonValue): ChecklistProgress {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: ChecklistProgress = {};
  for (const [id, entry] of Object.entries(value)) {
    if (entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.doneAt === "string" && typeof entry.doneById === "string") {
      out[id] = { doneAt: entry.doneAt, doneById: entry.doneById };
    }
  }
  return out;
}

/** Stored service field values (Lead.serviceDetails); anything malformed is dropped. */
export function readDetails(value: Prisma.JsonValue): ServiceDetails {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: ServiceDetails = {};
  for (const [key, v] of Object.entries(value)) {
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[key] = v;
  }
  return out;
}

/** Messages for stored values that no longer match their field (e.g. an option removed in Settings). */
export function invalidServiceValues(fields: ServiceField[], details: ServiceDetails, phase: ServiceFieldPhase) {
  return visibleFields(fields, details, phase)
    .map((f) => validateFieldValue(f, details[f.key]))
    .filter((m): m is string => !!m)
    .map((m) => `Fix: ${m}`);
}

export const nextPhase = (p: LeadJourneyPhase) => LEAD_JOURNEY_PHASES[LEAD_JOURNEY_PHASES.indexOf(p) + 1];
export const previousPhase = (p: LeadJourneyPhase) => LEAD_JOURNEY_PHASES[LEAD_JOURNEY_PHASES.indexOf(p) - 1];
export const phaseLabel = (p: LeadJourneyPhase) => LEAD_JOURNEY_PHASE_INFO[p].label;

type LeadForJourney = {
  sourceId: string | null;
  serviceId: string | null;
  firstContactAt: Date | null;
  firstContactChannel: string | null;
  firstContactOutcome: string | null;
  estimatedAmount: Prisma.Decimal | null;
  currency: string | null;
  requestedTermMonths: number | null;
  loanPurposeId: string | null;
  monthlyIncome: Prisma.Decimal | null;
  journeyChecklist: Prisma.JsonValue;
  serviceDetails: Prisma.JsonValue;
  serviceRequirements: Prisma.JsonValue;
};

type ServiceForJourney = Pick<
  Service,
  "name" | "category" | "isActive" | "currency" | "minAmount" | "maxAmount" | "minTermMonths" | "maxTermMonths" | "formFields" | "requirements"
>;

const fmt = (d: Prisma.Decimal) => d.toNumber().toLocaleString("en-ZM");

/**
 * What still has to be done before each phase can be left. These rules are the server's;
 * the web app only displays them.
 */
export function phaseBlockers(
  lead: LeadForJourney,
  service: ServiceForJourney | null,
  checklists: JourneyChecklists,
): Record<LeadJourneyPhase, string[]> {
  const progress = readProgress(lead.journeyChecklist);
  const requiredItems = (phase: LeadJourneyPhase) =>
    checklists[phase].filter((item) => item.required && !progress[item.id]).map((item) => `Tick “${item.label}”`);

  const capture: string[] = [];
  if (!lead.sourceId) capture.push("Choose how the lead found us (source)");
  if (!lead.serviceId) capture.push("Choose the service they want");
  else if (service && !service.isActive) capture.push(`“${service.name}” is no longer offered — choose another service`);

  const fields = parseServiceFields(service?.formFields);
  const details = readDetails(lead.serviceDetails);
  if (service) capture.push(...missingServiceFields(fields, details, "CAPTURE"), ...invalidServiceValues(fields, details, "CAPTURE"));

  const firstContact: string[] = [];
  if (!lead.firstContactAt) firstContact.push("Record when the first contact happened");
  if (!lead.firstContactChannel) firstContact.push("Record how the first contact happened");
  if (!lead.firstContactOutcome) firstContact.push("Record the outcome of the first contact");

  // LOAN asks amount, term, purpose and income; SAVINGS only the deposit amount; other services none.
  // A lead without a service is treated as a loan (Capture blocks it anyway).
  const category = service?.category ?? "LOAN";
  const needs: string[] = [];
  if (category === "LOAN") {
    if (!lead.estimatedAmount) needs.push("Enter the amount requested");
    if (!lead.requestedTermMonths) needs.push("Enter the term in months");
    if (!lead.loanPurposeId) needs.push("Choose the loan purpose");
    if (!lead.monthlyIncome) needs.push("Enter monthly income or business turnover");
  } else if (category === "SAVINGS") {
    if (!lead.estimatedAmount) needs.push("Enter the deposit amount");
  }
  if (service && lead.estimatedAmount) {
    if (service.currency && lead.currency && service.currency !== lead.currency) {
      needs.push(`${service.name} is offered in ${service.currency}; enter the amount in ${service.currency}`);
    }
    if (service.minAmount && lead.estimatedAmount.lessThan(service.minAmount)) {
      needs.push(`Amount is below the ${service.name} minimum of ${fmt(service.minAmount)}`);
    }
    if (service.maxAmount && lead.estimatedAmount.greaterThan(service.maxAmount)) {
      needs.push(`Amount is above the ${service.name} maximum of ${fmt(service.maxAmount)}`);
    }
  }
  if (service && lead.requestedTermMonths) {
    if (service.minTermMonths && lead.requestedTermMonths < service.minTermMonths) {
      needs.push(`Term is below the ${service.name} minimum of ${service.minTermMonths} months`);
    }
    if (service.maxTermMonths && lead.requestedTermMonths > service.maxTermMonths) {
      needs.push(`Term is above the ${service.name} maximum of ${service.maxTermMonths} months`);
    }
  }

  if (service) needs.push(...missingServiceFields(fields, details, "NEEDS_ASSESSMENT"), ...invalidServiceValues(fields, details, "NEEDS_ASSESSMENT"));

  const requirementProgress = readProgress(lead.serviceRequirements);
  const requirements = applicableRequirements(parseServiceRequirements(service?.requirements), details)
    .filter((r) => r.required && !requirementProgress[r.id])
    .map((r) => `Tick “${r.label}”`);

  return {
    CAPTURE: [...capture, ...requiredItems("CAPTURE")],
    FIRST_CONTACT: [...firstContact, ...requiredItems("FIRST_CONTACT")],
    NEEDS_ASSESSMENT: [...needs, ...requiredItems("NEEDS_ASSESSMENT")],
    QUALIFICATION: [...requirements, ...requiredItems("QUALIFICATION")],
    CONVERSION: requiredItems("CONVERSION"),
  };
}

/** True when an item id exists in any phase's configured checklist. */
export function findChecklistItem(checklists: JourneyChecklists, itemId: string) {
  for (const phase of LEAD_JOURNEY_PHASES) {
    const item = checklists[phase].find((i) => i.id === itemId);
    if (item) return { phase, item };
  }
  return null;
}

/**
 * Applies submitted values for one phase's service fields on top of the stored values.
 * Keys that aren't fields of the service in that phase are ignored; null/"" clears a value;
 * every other value must pass the field's validation. Values for fields of other phases or of a
 * previous service are kept untouched (they're ignored while not applicable).
 */
export function mergeServiceDetails(
  fields: ServiceField[],
  stored: ServiceDetails,
  incoming: Record<string, string | number | boolean | null> | undefined,
  phase: ServiceFieldPhase,
): { details: ServiceDetails; changedKeys: string[]; errors: Record<string, string> } {
  const details: ServiceDetails = { ...stored };
  const changedKeys: string[] = [];
  const errors: Record<string, string> = {};
  if (!incoming) return { details, changedKeys, errors };
  for (const [key, raw] of Object.entries(incoming)) {
    const field = fields.find((f) => f.key === key && f.phase === phase);
    if (!field) continue;
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === null || value === "") {
      if (key in details) {
        delete details[key];
        changedKeys.push(key);
      }
      continue;
    }
    const error = validateFieldValue(field, value);
    if (error) {
      errors[key] = error;
      continue;
    }
    if (details[key] !== value) {
      details[key] = value;
      changedKeys.push(key);
    }
  }
  return { details, changedKeys, errors };
}
