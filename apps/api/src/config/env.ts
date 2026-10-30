import { z } from "zod";

const hexKey = z
  .string()
  .regex(/^[0-9a-f]{64}$/i, "must be 32 bytes as 64 hex characters (openssl rand -hex 32)");

const optional = z
  .string()
  .optional()
  .transform((s) => (s ? s : undefined));

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.string().url(),
    APP_URL: z.string().url().default("http://localhost:5173"),
    // AES-256-GCM key for customer identity numbers, and a separate HMAC key for duplicate lookup.
    IDENTIFIER_ENCRYPTION_KEY: hexKey,
    IDENTIFIER_HMAC_KEY: hexKey,
    // Shared secret the LMS uses to sign webhook payloads (HMAC-SHA256).
    LMS_WEBHOOK_SECRET: z.string().min(32),
    // Organization that inbound LMS events belong to (single institution for now).
    LMS_ORGANIZATION_CODE: z.string().default("DEMO"),

    // ---- Omnichannel ----
    // Organization that inbound messages and delivery reports belong to (single institution for now).
    OMNI_ORGANIZATION_CODE: z.string().default("DEMO"),
    // "off" stops this API instance from sending queued messages (e.g. on a web-only replica).
    OMNI_DISPATCHER: z.enum(["on", "off"]).default("on"),
    // Token appended to provider callback URLs (?token=...) for providers that don't sign callbacks.
    OMNI_WEBHOOK_TOKEN: optional.pipe(z.string().min(24).optional()),
    // SMS: "sandbox" simulates sending and delivery; "africastalking" sends for real.
    COMMS_SMS_PROVIDER: z.enum(["sandbox", "africastalking"]).default("sandbox"),
    AT_USERNAME: optional,
    AT_API_KEY: optional,
    AT_SENDER_ID: optional,
    AT_USE_SANDBOX_API: z.enum(["true", "false"]).default("false"),
    // WhatsApp: "sandbox" simulates; "meta" uses the WhatsApp Cloud API.
    COMMS_WHATSAPP_PROVIDER: z.enum(["sandbox", "meta"]).default("sandbox"),
    WHATSAPP_ACCESS_TOKEN: optional,
    WHATSAPP_PHONE_NUMBER_ID: optional,
    WHATSAPP_APP_SECRET: optional,
    WHATSAPP_VERIFY_TOKEN: optional,
  })
  .superRefine((e, ctx) => {
    if (e.COMMS_SMS_PROVIDER === "africastalking" && (!e.AT_USERNAME || !e.AT_API_KEY)) {
      ctx.addIssue({ code: "custom", path: ["AT_API_KEY"], message: "AT_USERNAME and AT_API_KEY are required for Africa's Talking" });
    }
    if (e.COMMS_WHATSAPP_PROVIDER === "meta" && (!e.WHATSAPP_ACCESS_TOKEN || !e.WHATSAPP_PHONE_NUMBER_ID || !e.WHATSAPP_APP_SECRET || !e.WHATSAPP_VERIFY_TOKEN)) {
      ctx.addIssue({ code: "custom", path: ["WHATSAPP_ACCESS_TOKEN"], message: "WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN are required for WhatsApp" });
    }
    if (e.NODE_ENV === "production" && (e.COMMS_SMS_PROVIDER === "sandbox" || e.COMMS_WHATSAPP_PROVIDER === "sandbox")) {
      ctx.addIssue({ code: "custom", path: ["COMMS_SMS_PROVIDER"], message: "Sandbox messaging providers can't be used in production" });
    }
    if (e.NODE_ENV === "production" && e.COMMS_SMS_PROVIDER === "africastalking" && !e.OMNI_WEBHOOK_TOKEN) {
      ctx.addIssue({ code: "custom", path: ["OMNI_WEBHOOK_TOKEN"], message: "OMNI_WEBHOOK_TOKEN is required to accept SMS callbacks in production" });
    }
  });

export const env = envSchema.parse(process.env);
