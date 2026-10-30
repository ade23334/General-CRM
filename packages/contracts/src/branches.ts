import { z } from "zod";
import { emailSchema, idSchema, optionalText, phoneSchema } from "./common.js";

export const branchRecordStatusSchema = z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]);
export type BranchRecordStatus = z.infer<typeof branchRecordStatusSchema>;

const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - or _")
  .transform((s) => s.toUpperCase());

export const branchInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema.optional().or(z.literal("").transform(() => undefined)),
  email: emailSchema.optional().or(z.literal("").transform(() => undefined)),
  address: optionalText(500),
  timezone: optionalText(64),
});
export type BranchInput = z.infer<typeof branchInputSchema>;

export const branchUpdateSchema = branchInputSchema.extend({ id: idSchema });

export const setBranchRecordStatusSchema = z.object({ id: idSchema, status: branchRecordStatusSchema });

export const departmentListSchema = z.object({ branchId: idSchema.optional() });

export const departmentInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  description: optionalText(500),
  branchId: idSchema.optional().or(z.literal("").transform(() => undefined)),
});
export type DepartmentInput = z.infer<typeof departmentInputSchema>;

export const departmentUpdateSchema = departmentInputSchema.extend({ id: idSchema });
