import { z } from "zod";

/** Staff password rules, shared by the server (enforced) and the web app (live hints). */
export const PASSWORD_RULES = [
  { id: "length", label: "At least 12 characters", test: (p: string) => p.length >= 12 },
  { id: "letter", label: "Contains a letter", test: (p: string) => /[A-Za-z]/.test(p) },
  { id: "number", label: "Contains a number or symbol", test: (p: string) => /[^A-Za-z]/.test(p) },
] as const;

export const newPasswordSchema = z
  .string()
  .max(256, "Use at most 256 characters")
  .refine((p) => PASSWORD_RULES.every((r) => r.test(p)), "Use at least 12 characters, with letters and at least one number or symbol");

export const requestPasswordResetSchema = z.object({
  email: z.string().trim().email("Enter your work email address").max(254),
});

/** Reset tokens are 32 random bytes, base64url-encoded (43 characters). */
export const resetTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "This reset link is invalid");

export const resetPasswordSchema = z
  .object({
    token: resetTokenSchema,
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords don't match" });

export const RESET_LINK_TTL_MINUTES = 30;
