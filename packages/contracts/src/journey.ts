import { z } from "zod";

/** The five fixed phases of the lead journey, in order. */
export const LEAD_JOURNEY_PHASES = ["CAPTURE", "FIRST_CONTACT", "NEEDS_ASSESSMENT", "QUALIFICATION", "CONVERSION"] as const;
export type LeadJourneyPhase = (typeof LEAD_JOURNEY_PHASES)[number];
export const leadJourneyPhaseSchema = z.enum(LEAD_JOURNEY_PHASES);

export const LEAD_JOURNEY_PHASE_INFO: Record<LeadJourneyPhase, { label: string; description: string }> = {
  CAPTURE: { label: "Capture", description: "Who the prospect is, how they found us and which service they want." },
  FIRST_CONTACT: { label: "First contact", description: "The first call or visit and what came out of it." },
  NEEDS_ASSESSMENT: { label: "Needs assessment", description: "Amount, term, purpose and the prospect's ability to repay." },
  QUALIFICATION: { label: "Qualification", description: "Eligibility checks and KYC documents seen." },
  CONVERSION: { label: "Conversion", description: "Agreement to proceed; convert to a customer and opportunity." },
};

/** Lead status the lead takes on when it enters each phase (Lost/Disqualified/Converted are set separately). */
export const PHASE_ENTRY_STATUS: Record<LeadJourneyPhase, "NEW" | "CONTACTED" | "QUALIFICATION" | "QUALIFIED"> = {
  CAPTURE: "NEW",
  FIRST_CONTACT: "NEW",
  NEEDS_ASSESSMENT: "CONTACTED",
  QUALIFICATION: "QUALIFICATION",
  CONVERSION: "QUALIFIED",
};

export const checklistItemSchema = z.object({
  /** Stable id stored in each lead's progress; never reuse an id for a different meaning. */
  id: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/, "Use lowercase letters, numbers and underscores"),
  label: z.string().trim().min(1).max(160),
  required: z.boolean(),
});
export type ChecklistItem = z.infer<typeof checklistItemSchema>;

export const journeyChecklistsSchema = z.object({
  CAPTURE: z.array(checklistItemSchema).max(20),
  FIRST_CONTACT: z.array(checklistItemSchema).max(20),
  NEEDS_ASSESSMENT: z.array(checklistItemSchema).max(20),
  QUALIFICATION: z.array(checklistItemSchema).max(20),
  CONVERSION: z.array(checklistItemSchema).max(20),
});
export type JourneyChecklists = z.infer<typeof journeyChecklistsSchema>;

export const DEFAULT_JOURNEY_CHECKLISTS: JourneyChecklists = {
  CAPTURE: [{ id: "consent_to_contact", label: "Prospect agreed to be contacted", required: true }],
  FIRST_CONTACT: [
    { id: "products_explained", label: "Explained the relevant products and charges", required: false },
    { id: "next_step_agreed", label: "Agreed a next step with the prospect", required: true },
  ],
  NEEDS_ASSESSMENT: [
    { id: "income_source_discussed", label: "Discussed source of income or business", required: true },
    { id: "repayment_capacity_discussed", label: "Discussed repayment capacity", required: false },
  ],
  QUALIFICATION: [
    { id: "nrc_seen", label: "Valid NRC or passport seen", required: true },
    { id: "proof_of_residence_seen", label: "Proof of residence seen", required: true },
    { id: "eligibility_criteria_met", label: "Meets age and residency criteria", required: true },
    { id: "business_visit_done", label: "Business or home visit done", required: false },
  ],
  CONVERSION: [{ id: "customer_agreed_to_apply", label: "Prospect agreed to apply", required: true }],
};

/** Admin-managed dropdown lists. */
export const LOOKUP_LISTS = {
  LOSS_REASON: { label: "Loss reasons", description: "Why a lead or opportunity was lost." },
  DISQUALIFY_REASON: { label: "Disqualification reasons", description: "Why a lead didn't qualify." },
  CONTACT_RELATIONSHIP: { label: "Contact relationships", description: "How a customer contact is related (spouse, guarantor…)." },
  ADDRESS_TYPE: { label: "Address types", description: "Home, business, postal…" },
  LOAN_PURPOSE: { label: "Loan purposes", description: "What a loan will be used for." },
  DOCUMENT_TYPE: { label: "Document types", description: "What kind of document a file is (NRC, payslip, bank statement…)." },
  TICKET_CATEGORY: { label: "Support ticket categories", description: "What a customer's support request is about." },
} as const;
export type LookupListKey = keyof typeof LOOKUP_LISTS;
export const LOOKUP_LIST_KEYS = Object.keys(LOOKUP_LISTS) as LookupListKey[];
export const lookupListKeySchema = z.enum(LOOKUP_LIST_KEYS as [LookupListKey, ...LookupListKey[]]);

export const SERVICE_CATEGORIES = ["LOAN", "SAVINGS", "INSURANCE", "OTHER"] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];
export const serviceCategorySchema = z.enum(SERVICE_CATEGORIES);
