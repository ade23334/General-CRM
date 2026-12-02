import { z } from "zod";

// The signed-in user's own profile. Changing one's mobile number needs the current password and a code
// sent by SMS to the new number, because the number also receives password-reset links.

/** Minutes a phone confirmation code stays valid. */
export const PHONE_CODE_TTL_MINUTES = 10;
/** Wrong codes allowed before the pending change is cancelled. */
export const PHONE_CODE_MAX_ATTEMPTS = 5;
/** Seconds before another code can be requested. */
export const PHONE_CODE_RESEND_SECONDS = 60;

export const phoneChangeRequestSchema = z.object({
  phone: z.string().trim().min(9, "Enter a mobile number").max(20),
  currentPassword: z.string().min(1, "Enter your current password").max(256),
});

export const phoneChangeConfirmSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
});
