import { z } from "zod";

/** Standard API error envelope shared by API and web. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    correlationId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Paginated list with optional free-text search. Modules extend this with their own filters. */
export const listQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const idSchema = z.string().uuid();
export const byIdSchema = z.object({ id: idSchema });

/** Money travels as a decimal string ("1250.50"), never a float. */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter an amount like 1250 or 1250.50");

export const currencySchema = z
  .string()
  .trim()
  .length(3)
  .transform((s) => s.toUpperCase());

/** Optional text field from a form: empty string becomes undefined. */
export const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => (s ? s : undefined));

export const phoneSchema = z
  .string()
  .trim()
  .min(7, "Enter a valid phone number")
  .max(20)
  .regex(/^\+?[\d\s()-]+$/, "Enter a valid phone number");

export const emailSchema = z.string().trim().email().max(254);
