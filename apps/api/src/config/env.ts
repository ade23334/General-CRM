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

    // ---- Sessions ----
    // Sign a session out after this many minutes without the person using the app. 0 = never (refused in production).
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(0).max(24 * 60).default(30),

    // ---- LMS hand-off (opportunity -> loan application) ----
    // "off" hides "Send to LMS"; "sandbox" accepts applications locally (development); "http" posts them to the LMS.
    LMS_HANDOFF_MODE: z.enum(["off", "sandbox", "http"]).default("sandbox"),
    // Full URL the LMS accepts applications on, e.g. https://lms.example/api/crm/applications
    LMS_APPLICATION_URL: optional.pipe(z.string().url().optional()),
    // Shared secret used to sign outbound applications (HMAC-SHA256, same scheme as the inbound webhook).
    LMS_OUTBOUND_SECRET: optional.pipe(z.string().min(32).optional()),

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

    // ---- Documents ----
    // "local" keeps files in STORAGE_LOCAL_DIR (development only); "s3" uses an S3-compatible bucket.
    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().default("./storage"),
    S3_BUCKET: optional,
    S3_REGION: optional,
    // Set for non-AWS providers (Cloudflare R2, MinIO), e.g. https://<account>.r2.cloudflarestorage.com
    S3_ENDPOINT: optional,
    S3_ACCESS_KEY_ID: optional,
    S3_SECRET_ACCESS_KEY: optional,
    // "sandbox" flags only the EICAR test file (development only); "clamav" uses a ClamAV daemon.
    DOCUMENT_SCANNER: z.enum(["sandbox", "clamav"]).default("sandbox"),
    CLAMAV_HOST: z.string().default("127.0.0.1"),
    CLAMAV_PORT: z.coerce.number().int().default(3310),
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
    if (e.STORAGE_DRIVER === "s3" && (!e.S3_BUCKET || !e.S3_REGION || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY)) {
      ctx.addIssue({ code: "custom", path: ["S3_BUCKET"], message: "S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for S3 storage" });
    }
    if (e.NODE_ENV === "production" && (e.STORAGE_DRIVER === "local" || e.DOCUMENT_SCANNER === "sandbox")) {
      ctx.addIssue({ code: "custom", path: ["STORAGE_DRIVER"], message: "Local document storage and the sandbox scanner can't be used in production" });
    }
    if (e.NODE_ENV === "production" && e.SESSION_IDLE_MINUTES === 0) {
      ctx.addIssue({ code: "custom", path: ["SESSION_IDLE_MINUTES"], message: "Production needs a SESSION_IDLE_MINUTES above 0" });
    }
    if (e.LMS_HANDOFF_MODE === "http" && (!e.LMS_APPLICATION_URL || !e.LMS_OUTBOUND_SECRET)) {
      ctx.addIssue({ code: "custom", path: ["LMS_APPLICATION_URL"], message: "LMS_APPLICATION_URL and LMS_OUTBOUND_SECRET are required when LMS_HANDOFF_MODE=http" });
    }
    if (e.NODE_ENV === "production" && e.LMS_HANDOFF_MODE === "sandbox") {
      ctx.addIssue({ code: "custom", path: ["LMS_HANDOFF_MODE"], message: "The sandbox LMS hand-off can't be used in production (use http or off)" });
    }
    if (e.NODE_ENV === "production" && e.COMMS_SMS_PROVIDER === "africastalking" && !e.OMNI_WEBHOOK_TOKEN) {
      ctx.addIssue({ code: "custom", path: ["OMNI_WEBHOOK_TOKEN"], message: "OMNI_WEBHOOK_TOKEN is required to accept SMS callbacks in production" });
    }
  });

export const env = envSchema.parse(process.env);
