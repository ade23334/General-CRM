import { z } from "zod";
import { currencySchema, idSchema, moneySchema, optionalText } from "./common.js";
import { checklistItemSchema, lookupListKeySchema, serviceCategorySchema } from "./journey.js";
import { serviceFormFieldsSchema, serviceRequirementsSchema } from "./services.js";

/** Optional image reference: an HTTPS URL or a same-origin path such as /logo.png. */
const brandImageUrl = () =>
  z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      if (!value) return true;
      if (value.startsWith("/") && !value.startsWith("//")) return true;
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }, "Use an HTTPS URL or a local path starting with /")
    .optional()
    .transform((value) => value || undefined);

export const organizationProfileSchema = z.object({
  name: z.string().trim().min(2).max(160),
  brandName: optionalText(100),
  shortName: optionalText(16),
  tagline: optionalText(140),
  logoUrl: brandImageUrl(),
  heroImageUrl: brandImageUrl(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #001a49"),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #356998"),
  timezone: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown timezone, e.g. Africa/Lusaka"),
  currency: currencySchema.refine((c) => /^[A-Z]{3}$/.test(c), "Use a 3-letter ISO code, e.g. ZMW"),
});
export type OrganizationProfileInput = z.infer<typeof organizationProfileSchema>;

export const organizationBrandingSchema = organizationProfileSchema.pick({
  brandName: true,
  shortName: true,
  tagline: true,
  logoUrl: true,
  heroImageUrl: true,
  primaryColor: true,
  accentColor: true,
});
export type OrganizationBranding = z.infer<typeof organizationBrandingSchema>;

/** Images an admin can upload for the organization's branding. Stored in the CRM's own database. */
export const BRAND_IMAGE_KINDS = ["logo", "hero"] as const;
export type BrandImageKind = (typeof BRAND_IMAGE_KINDS)[number];
/** Largest stored image. The browser shrinks pictures before upload, so originals can be bigger. */
export const BRAND_IMAGE_MAX_BYTES: Record<BrandImageKind, number> = { logo: 1 * 1024 * 1024, hero: 2 * 1024 * 1024 };
/** Largest original file an admin can pick before it is shrunk in the browser. */
export const BRAND_IMAGE_MAX_SOURCE_BYTES = 25 * 1024 * 1024;
/** Longest edge, in pixels, the browser scales each image down to before upload. */
export const BRAND_IMAGE_MAX_DIMENSION: Record<BrandImageKind, number> = { logo: 1000, hero: 2400 };
export const BRAND_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export const brandImageUploadSchema = z.object({
  kind: z.enum(BRAND_IMAGE_KINDS),
  /** File contents, base64-encoded (no data: prefix). */
  dataBase64: z
    .string()
    .min(1)
    .max(Math.ceil((BRAND_IMAGE_MAX_BYTES.hero * 4) / 3) + 8),
});
export const brandImageKindSchema = z.object({ kind: z.enum(BRAND_IMAGE_KINDS) });

export const leadSourceInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers or _")
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(80),
  description: optionalText(500),
});
export type LeadSourceInput = z.infer<typeof leadSourceInputSchema>;

export const leadSourceUpdateSchema = leadSourceInputSchema.extend({ id: idSchema });
export const leadSourceSetActiveSchema = z.object({ id: idSchema, isActive: z.boolean() });

export const pipelineStagesSchema = z.object({
  stages: z
    .array(z.string().trim().min(1, "Stage names can't be empty").max(40))
    .min(1, "Keep at least one stage")
    .max(20)
    .refine((s) => new Set(s.map((x) => x.toLowerCase())).size === s.length, "Stage names must be unique"),
});

export const tagInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #356998")
    .optional()
    .or(z.literal("").transform(() => undefined)),
});
export type TagInput = z.infer<typeof tagInputSchema>;

export const tagUpdateSchema = tagInputSchema.extend({ id: idSchema });

// ---------------------------------------------------------------------------
// Services catalogue
// ---------------------------------------------------------------------------

/** Optional amount from a form: "" or missing → undefined, otherwise a decimal string. */
const optionalMoney = z
  .union([moneySchema, z.literal("")])
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalTerm = z
  .number()
  .int("Whole months only")
  .min(1, "At least 1 month")
  .max(480, "At most 480 months")
  .nullable()
  .optional()
  .transform((v) => (v == null ? undefined : v));

const serviceFields = z.object({
  category: serviceCategorySchema,
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers or _")
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  description: optionalText(1000),
  currency: z
    .union([currencySchema.refine((c) => /^[A-Z]{3}$/.test(c), "Use a 3-letter ISO code, e.g. ZMW"), z.literal("")])
    .optional()
    .transform((v) => (v ? v : undefined)),
  minAmount: optionalMoney,
  maxAmount: optionalMoney,
  minTermMonths: optionalTerm,
  maxTermMonths: optionalTerm,
  sortOrder: z.number().int().min(0).max(9999).default(0),
});

type ServiceFields = z.infer<typeof serviceFields>;
function checkServiceRanges(s: ServiceFields, ctx: z.RefinementCtx) {
  if (s.minAmount && s.maxAmount && Number(s.maxAmount) < Number(s.minAmount)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxAmount"], message: "Maximum must be at least the minimum" });
  }
  if (s.minTermMonths && s.maxTermMonths && s.maxTermMonths < s.minTermMonths) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxTermMonths"], message: "Maximum term must be at least the minimum" });
  }
}

export const serviceInputSchema = serviceFields.superRefine(checkServiceRanges);
export type ServiceInput = z.input<typeof serviceInputSchema>;
export const serviceUpdateSchema = serviceFields.extend({ id: idSchema }).superRefine(checkServiceRanges);
export const serviceSetActiveSchema = z.object({ id: idSchema, isActive: z.boolean() });

// ---------------------------------------------------------------------------
// Dropdown lists (LookupValue)
// ---------------------------------------------------------------------------

const lookupCode = z
  .string()
  .trim()
  .max(60)
  .regex(/^[A-Za-z0-9_]*$/, "Use letters, numbers or _")
  .transform((s) => s.toUpperCase());

export const lookupListQuerySchema = z.object({ listKey: lookupListKeySchema });
export const lookupCreateSchema = z.object({
  listKey: lookupListKeySchema,
  label: z.string().trim().min(1, "Enter a label").max(80),
  /** Derived from the label when blank. */
  code: lookupCode.optional(),
});
export const lookupUpdateSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1, "Enter a label").max(80),
  code: lookupCode.refine((c) => c.length > 0, "Enter a code"),
});
export const lookupSetActiveSchema = z.object({ id: idSchema, isActive: z.boolean() });
export const lookupReorderSchema = z.object({ listKey: lookupListKeySchema, ids: z.array(idSchema).min(1).max(500) });

// ---------------------------------------------------------------------------
// Lead journey checklists
// ---------------------------------------------------------------------------

/** Item as edited in Settings: existing items keep their id; new items omit it and get one from the label. */
export const checklistItemEditSchema = checklistItemSchema.extend({ id: checklistItemSchema.shape.id.optional() });
const phaseItems = z.array(checklistItemEditSchema).max(20, "At most 20 items per phase");
export const journeyChecklistsUpdateSchema = z.object({
  CAPTURE: phaseItems,
  FIRST_CONTACT: phaseItems,
  NEEDS_ASSESSMENT: phaseItems,
  QUALIFICATION: phaseItems,
  CONVERSION: phaseItems,
});
export type JourneyChecklistsUpdate = z.infer<typeof journeyChecklistsUpdateSchema>;

/** "Valid NRC seen!" → "valid_nrc_seen" */
export function slugifyLabel(label: string) {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  return slug || "item";
}

// ---------------------------------------------------------------------------
// Service lead form & requirements
// ---------------------------------------------------------------------------

export const serviceFormUpdateSchema = z.object({ id: idSchema, formFields: serviceFormFieldsSchema });
export const serviceRequirementsUpdateSchema = z.object({ id: idSchema, requirements: serviceRequirementsSchema });
