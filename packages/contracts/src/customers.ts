import { z } from "zod";
import { emailSchema, idSchema, listQuerySchema, optionalText, phoneSchema } from "./common.js";
import { customerTypeSchema } from "./leads.js";

export const CUSTOMER_STATUSES = ["PROSPECT", "ACTIVE", "DORMANT", "INACTIVE", "RESTRICTED", "ARCHIVED"] as const;
export const IDENTIFIER_TYPES = ["NATIONAL_ID", "PASSPORT", "BUSINESS_REGISTRATION", "TAX_ID", "OTHER"] as const;

export const customerStatusSchema = z.enum(CUSTOMER_STATUSES);
export const identifierTypeSchema = z.enum(IDENTIFIER_TYPES);
export type CustomerStatus = z.infer<typeof customerStatusSchema>;
export type IdentifierType = z.infer<typeof identifierTypeSchema>;

const optionalEmail = z
  .union([emailSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

const optionalPhone = z
  .union([phoneSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

const optionalId = z
  .union([idSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

/** Optional date from a form ("2026-10-30") or a Date; empty becomes undefined. */
const optionalDate = z
  .union([z.date(), z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Enter a valid date"), z.literal("")])
  .optional()
  .transform((d) => (d ? new Date(d) : undefined))
  .refine((d) => d === undefined || !Number.isNaN(d.getTime()), "Enter a valid date");

const countryCode = z
  .union([z.string().trim().length(2), z.literal("")])
  .optional()
  .transform((s) => (s ? s.toUpperCase() : undefined));

export const customerListQuerySchema = listQuerySchema.extend({
  status: customerStatusSchema.optional(),
  customerType: customerTypeSchema.optional(),
  ownerId: idSchema.optional(),
  branchId: idSchema.optional(),
  tagId: idSchema.optional(),
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export const customerOptionsQuerySchema = z.object({ search: z.string().trim().max(100).optional() });

const profileFields = {
  customerType: customerTypeSchema,
  firstName: optionalText(100),
  middleName: optionalText(100),
  lastName: optionalText(100),
  businessName: optionalText(200),
  dateOfBirth: optionalDate,
  primaryPhone: optionalPhone,
  primaryEmail: optionalEmail,
  notes: optionalText(4000),
  ownerId: optionalId,
};

const requireName = <T extends { customerType: string; firstName?: string; lastName?: string; businessName?: string }>(v: T) =>
  v.customerType === "BUSINESS" ? !!v.businessName : !!v.firstName && !!v.lastName;

const nameMessage = { message: "Individuals need a first and last name; businesses need a business name", path: ["firstName"] };

export const customerCreateSchema = z
  .object({
    ...profileFields,
    branchId: optionalId,
    confirmDuplicate: z.boolean().default(false),
  })
  .refine(requireName, nameMessage);
export type CustomerCreateInput = z.input<typeof customerCreateSchema>;

export const customerUpdateSchema = z
  .object({ id: idSchema, ...profileFields })
  .refine(requireName, nameMessage);
export type CustomerUpdateInput = z.input<typeof customerUpdateSchema>;

export const customerSetStatusSchema = z.object({ id: idSchema, status: customerStatusSchema });

export const contactInputSchema = z.object({
  customerId: idSchema,
  name: z.string().trim().min(1, "Name is required").max(200),
  relationship: optionalText(100),
  phone: optionalPhone,
  email: optionalEmail,
  isPrimary: z.boolean().default(false),
});
export const contactUpdateSchema = contactInputSchema.omit({ customerId: true }).extend({ id: idSchema });
export type ContactInput = z.input<typeof contactInputSchema>;

export const addressInputSchema = z.object({
  customerId: idSchema,
  addressType: z.string().trim().min(1).max(50),
  line1: z.string().trim().min(1, "Address line 1 is required").max(200),
  line2: optionalText(200),
  city: optionalText(100),
  province: optionalText(100),
  countryCode,
  postalCode: optionalText(20),
  isPrimary: z.boolean().default(false),
});
export const addressUpdateSchema = addressInputSchema.omit({ customerId: true }).extend({ id: idSchema });
export type AddressInput = z.input<typeof addressInputSchema>;

export const customerSetTagsSchema = z.object({ customerId: idSchema, tagIds: z.array(idSchema).max(50) });

export const identifierAddSchema = z.object({
  customerId: idSchema,
  type: identifierTypeSchema,
  value: z.string().trim().min(3, "Enter the identity number").max(64),
  issuingCountry: countryCode,
  expiresAt: optionalDate,
});
export type IdentifierAddInput = z.input<typeof identifierAddSchema>;

export const byChildIdSchema = z.object({ id: idSchema });

export const customerActivityQuerySchema = z.object({
  id: idSchema,
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
});
