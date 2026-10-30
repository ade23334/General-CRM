import type { Prisma, Service } from "@prisma/client";
import {
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  type JourneyChecklists,
  type LeadJourneyPhase,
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
};

const fmt = (d: Prisma.Decimal) => d.toNumber().toLocaleString("en-ZM");

/**
 * What still has to be done before each phase can be left. These rules are the server's;
 * the web app only displays them.
 */
export function phaseBlockers(
  lead: LeadForJourney,
  service: Pick<Service, "name" | "category" | "isActive" | "currency" | "minAmount" | "maxAmount" | "minTermMonths" | "maxTermMonths"> | null,
  checklists: JourneyChecklists,
): Record<LeadJourneyPhase, string[]> {
  const progress = readProgress(lead.journeyChecklist);
  const requiredItems = (phase: LeadJourneyPhase) =>
    checklists[phase].filter((item) => item.required && !progress[item.id]).map((item) => `Tick “${item.label}”`);

  const capture: string[] = [];
  if (!lead.sourceId) capture.push("Choose how the lead found us (source)");
  if (!lead.serviceId) capture.push("Choose the service they want");
  else if (service && !service.isActive) capture.push(`“${service.name}” is no longer offered — choose another service`);

  const firstContact: string[] = [];
  if (!lead.firstContactAt) firstContact.push("Record when the first contact happened");
  if (!lead.firstContactChannel) firstContact.push("Record how the first contact happened");
  if (!lead.firstContactOutcome) firstContact.push("Record the outcome of the first contact");

  const needs: string[] = [];
  if (!lead.estimatedAmount) needs.push("Enter the amount requested");
  if (!lead.requestedTermMonths) needs.push("Enter the term in months");
  if (service?.category === "LOAN" && !lead.loanPurposeId) needs.push("Choose the loan purpose");
  if (!lead.monthlyIncome) needs.push("Enter monthly income or business turnover");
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

  return {
    CAPTURE: [...capture, ...requiredItems("CAPTURE")],
    FIRST_CONTACT: [...firstContact, ...requiredItems("FIRST_CONTACT")],
    NEEDS_ASSESSMENT: [...needs, ...requiredItems("NEEDS_ASSESSMENT")],
    QUALIFICATION: requiredItems("QUALIFICATION"),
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
