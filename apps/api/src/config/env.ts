import { z } from "zod";

const hexKey = z
  .string()
  .regex(/^[0-9a-f]{64}$/i, "must be 32 bytes as 64 hex characters (openssl rand -hex 32)");

const envSchema = z.object({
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
});

export const env = envSchema.parse(process.env);
