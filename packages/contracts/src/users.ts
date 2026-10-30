import { z } from "zod";
import { emailSchema, idSchema, listQuerySchema, optionalText, phoneSchema } from "./common.js";
import { PERMISSION_CODES, type PermissionCode } from "./permissions.js";

export const userStatusSchema = z.enum(["INVITED", "ACTIVE", "SUSPENDED", "DISABLED"]);
export type UserStatusValue = z.infer<typeof userStatusSchema>;

const optionalId = idSchema.optional().or(z.literal("").transform(() => undefined));

export const userListSchema = listQuerySchema.extend({
  status: userStatusSchema.optional(),
  branchId: idSchema.optional(),
});

const userFields = {
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  phone: phoneSchema.optional().or(z.literal("").transform(() => undefined)),
  branchId: optionalId,
  departmentId: optionalId,
  /** Additional branches the user may access, on top of their home branch. */
  branchIds: z.array(idSchema).max(100).default([]),
  /** Only honoured for callers with roles.manage. */
  roleIds: z.array(idSchema).max(50).optional(),
};

export const userCreateSchema = z.object({
  email: emailSchema,
  employeeTypeId: z.string().uuid("Choose an employee type"),
  ...userFields,
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z.object({ id: idSchema, employeeTypeId: optionalId, ...userFields });
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

export const userSetStatusSchema = z.object({
  id: idSchema,
  status: z.enum(["ACTIVE", "SUSPENDED", "DISABLED"]),
});

export const permissionCodeSchema = z.string().refine((c): c is PermissionCode => (PERMISSION_CODES as string[]).includes(c), {
  message: "Unknown permission",
});

export const roleInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers or _")
    .transform((s) => s.toUpperCase()),
  description: optionalText(500),
  permissions: z.array(permissionCodeSchema).max(200).default([]),
});
export type RoleInput = z.infer<typeof roleInputSchema>;

export const roleUpdateSchema = roleInputSchema.extend({ id: idSchema });

// ---- Employee types ----

export const employeeTypeInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers or _")
    .transform((s) => s.toUpperCase()),
  description: optionalText(500),
  sortOrder: z.number().int().min(0).max(999).default(0),
  permissions: z.array(permissionCodeSchema).max(200).default([]),
});
export type EmployeeTypeInput = z.infer<typeof employeeTypeInputSchema>;
export const employeeTypeUpdateSchema = employeeTypeInputSchema.extend({ id: idSchema });
export const employeeTypeSetActiveSchema = z.object({ id: idSchema, isActive: z.boolean() });

// ---- Permission matrix ----

export const permissionHolderTypeSchema = z.enum(["EMPLOYEE_TYPE", "GROUP"]);
export const setHolderPermissionSchema = z.object({
  holderType: permissionHolderTypeSchema,
  holderId: idSchema,
  code: permissionCodeSchema,
  granted: z.boolean(),
});
export const permissionHoldersSchema = z.object({ code: permissionCodeSchema });

// ---- Individual overrides ----

export const permissionEffectSchema = z.enum(["GRANT", "DENY"]);
export const userIdInputSchema = z.object({ userId: idSchema });
export const overrideSetSchema = z.object({
  userId: idSchema,
  code: permissionCodeSchema,
  effect: permissionEffectSchema,
  reason: z.string().trim().min(5, "Give a reason (at least 5 characters)").max(500),
  expiresAt: z.coerce
    .date()
    .nullable()
    .optional()
    .refine((d) => !d || d.getTime() > Date.now(), "Expiry must be in the future"),
});
export type OverrideSetInput = z.infer<typeof overrideSetSchema>;

/** Codes whose individual GRANT is audited as high severity. */
export const SENSITIVE_PERMISSIONS = ["roles.manage", "users.manage", "data.all_branches", "customers.identifiers"] as const;
