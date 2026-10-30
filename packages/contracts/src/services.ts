import { z } from "zod";

/**
 * Dynamic, per-service lead forms. Each Service carries `formFields` (extra questions shown on the
 * lead page in a given journey phase) and `requirements` (documents/conditions ticked during
 * Qualification). The helpers below are shared by the API (enforcement) and the web app (inline
 * feedback) so both always agree.
 */

export const SERVICE_FIELD_TYPES = ["TEXT", "LONG_TEXT", "NUMBER", "MONEY", "DATE", "PHONE", "SELECT", "YES_NO"] as const;
export type ServiceFieldType = (typeof SERVICE_FIELD_TYPES)[number];

/** Phases in which service fields can appear. Requirements always belong to Qualification. */
export const SERVICE_FIELD_PHASES = ["CAPTURE", "NEEDS_ASSESSMENT"] as const;
export type ServiceFieldPhase = (typeof SERVICE_FIELD_PHASES)[number];

const slug = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, numbers and underscores, starting with a letter");

/** Show/require something only when another field of the same service has a given value. */
export const conditionSchema = z.object({
  field: slug,
  equals: z.union([z.string(), z.boolean()]),
});
export type Condition = z.infer<typeof conditionSchema>;

export const serviceFieldSchema = z.object({
  key: slug,
  label: z.string().trim().min(1).max(120),
  type: z.enum(SERVICE_FIELD_TYPES),
  phase: z.enum(SERVICE_FIELD_PHASES),
  required: z.boolean(),
  helpText: z.string().trim().max(240).optional(),
  /** SELECT only. */
  options: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  /** Field is shown (and required, if `required`) only when this condition holds. */
  showWhen: conditionSchema.optional(),
});
export type ServiceField = z.infer<typeof serviceFieldSchema>;

export const serviceRequirementSchema = z.object({
  id: slug,
  label: z.string().trim().min(1).max(200),
  required: z.boolean(),
  /** Requirement applies only when this condition on the service's fields holds. */
  appliesWhen: conditionSchema.optional(),
});
export type ServiceRequirement = z.infer<typeof serviceRequirementSchema>;

export const serviceFormFieldsSchema = z
  .array(serviceFieldSchema)
  .max(40)
  .superRefine((fields, ctx) => {
    const keys = new Set<string>();
    fields.forEach((f, i) => {
      if (keys.has(f.key)) ctx.addIssue({ code: "custom", path: [i, "key"], message: `Duplicate field key "${f.key}"` });
      keys.add(f.key);
      if (f.type === "SELECT" && !f.options?.length) ctx.addIssue({ code: "custom", path: [i, "options"], message: `"${f.label}" needs at least one option` });
    });
    fields.forEach((f, i) => {
      if (f.showWhen && (!keys.has(f.showWhen.field) || f.showWhen.field === f.key)) {
        ctx.addIssue({ code: "custom", path: [i, "showWhen"], message: `"${f.label}" depends on an unknown field` });
      }
    });
  });

export const serviceRequirementsSchema = z
  .array(serviceRequirementSchema)
  .max(40)
  .superRefine((reqs, ctx) => {
    const ids = new Set<string>();
    reqs.forEach((r, i) => {
      if (ids.has(r.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `Duplicate requirement id "${r.id}"` });
      ids.add(r.id);
    });
  });

/** Safe parse of the JSON columns; anything malformed is treated as empty rather than crashing. */
export const parseServiceFields = (value: unknown): ServiceField[] => {
  const r = z.array(serviceFieldSchema).safeParse(value);
  return r.success ? r.data : [];
};
export const parseServiceRequirements = (value: unknown): ServiceRequirement[] => {
  const r = z.array(serviceRequirementSchema).safeParse(value);
  return r.success ? r.data : [];
};

export type ServiceDetails = Record<string, string | number | boolean | null>;

const isEmpty = (v: unknown) => v === undefined || v === null || v === "";

export function conditionHolds(cond: Condition | undefined, details: ServiceDetails) {
  if (!cond) return true;
  return details[cond.field] === cond.equals;
}

/** Fields currently visible for these values (conditional fields hidden when their condition fails). */
export const visibleFields = (fields: ServiceField[], details: ServiceDetails, phase?: ServiceFieldPhase) =>
  fields.filter((f) => (!phase || f.phase === phase) && conditionHolds(f.showWhen, details));

/** Requirements that apply for these values. */
export const applicableRequirements = (reqs: ServiceRequirement[], details: ServiceDetails) =>
  reqs.filter((r) => conditionHolds(r.appliesWhen, details));

/** Validates one value against its field definition; returns an error message or null. */
export function validateFieldValue(field: ServiceField, value: unknown): string | null {
  if (isEmpty(value)) return null;
  switch (field.type) {
    case "NUMBER":
      return typeof value === "number" && Number.isFinite(value) ? null : `${field.label} must be a number`;
    case "MONEY":
      return typeof value === "string" && /^\d{1,15}(\.\d{1,4})?$/.test(value) ? null : `${field.label} must be an amount like 1250 or 1250.50`;
    case "DATE":
      return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : `${field.label} must be a date`;
    case "PHONE":
      return typeof value === "string" && /^\+?[\d\s()-]{7,20}$/.test(value) ? null : `${field.label} must be a phone number`;
    case "SELECT":
      return typeof value === "string" && (field.options ?? []).includes(value) ? null : `Choose a valid option for ${field.label}`;
    case "YES_NO":
      return typeof value === "boolean" ? null : `${field.label} must be yes or no`;
    default:
      return typeof value === "string" && value.length <= (field.type === "LONG_TEXT" ? 2000 : 255) ? null : `${field.label} is too long`;
  }
}

/** Messages for required-but-empty visible fields in a phase (used as journey blockers). */
export function missingServiceFields(fields: ServiceField[], details: ServiceDetails, phase: ServiceFieldPhase): string[] {
  return visibleFields(fields, details, phase)
    .filter((f) => f.required && isEmpty(details[f.key]))
    .map((f) => `Enter ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}`);
}

// ---------------------------------------------------------------------------
// Definition checks used by the Settings editor (API enforcement + inline UI feedback)
// ---------------------------------------------------------------------------

/** Field types that can drive a condition. */
export const CONDITION_FIELD_TYPES: ServiceFieldType[] = ["YES_NO", "SELECT"];

const PHASE_ORDER: Record<ServiceFieldPhase, number> = { CAPTURE: 0, NEEDS_ASSESSMENT: 1 };

/**
 * Why a condition is invalid against the service's fields, or null if it's fine.
 * `forPhase`: a field may only depend on a field in the same or an earlier phase.
 */
export function conditionProblem(cond: Condition, fields: ServiceField[], forPhase?: ServiceFieldPhase, selfKey?: string): string | null {
  const target = fields.find((f) => f.key === cond.field);
  if (!target || target.key === selfKey) return "depends on a field that doesn't exist";
  if (!CONDITION_FIELD_TYPES.includes(target.type)) return `depends on "${target.label}", which isn't a Yes/No or Dropdown field`;
  if (target.showWhen) return `depends on "${target.label}", which is itself conditional`;
  if (forPhase && PHASE_ORDER[target.phase] > PHASE_ORDER[forPhase]) return `depends on "${target.label}", which is asked in a later phase`;
  if (target.type === "YES_NO" && typeof cond.equals !== "boolean") return `needs Yes or No for "${target.label}"`;
  if (target.type === "SELECT" && (typeof cond.equals !== "string" || !(target.options ?? []).includes(cond.equals))) {
    return `needs one of the options of "${target.label}"`;
  }
  return null;
}

/** Problems with a set of form fields as a whole (conditions only; shape is checked by serviceFormFieldsSchema). */
export function formDefinitionProblems(fields: ServiceField[]): string[] {
  return fields.flatMap((f) => {
    const p = f.showWhen ? conditionProblem(f.showWhen, fields, f.phase, f.key) : null;
    return p ? [`"${f.label}" ${p}`] : [];
  });
}

/** Problems with requirements' conditions against the service's fields. */
export function requirementDefinitionProblems(reqs: ServiceRequirement[], fields: ServiceField[]): string[] {
  return reqs.flatMap((r) => {
    const p = r.appliesWhen ? conditionProblem(r.appliesWhen, fields) : null;
    return p ? [`Requirement "${r.label}" ${p}`] : [];
  });
}

/** A stable, unique key/id for a new item from its label (avoiding taken and retired keys). */
export function uniqueSlug(label: string, taken: Iterable<string>) {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "f_$1")
      .slice(0, 50) || "field";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}
