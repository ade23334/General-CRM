import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I to avoid misreading

/**
 * Human-facing business reference such as LEAD-2610-7KX3QM. Uniqueness is guaranteed by the
 * database's (organizationId, reference) constraint; on the rare clash, retry with withUniqueRetry.
 */
export function generateReference(prefix: string, now = new Date()) {
  const yymm = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  let suffix = "";
  for (let i = 0; i < 6; i++) suffix += ALPHABET[randomInt(ALPHABET.length)];
  return `${prefix}-${yymm}-${suffix}`;
}

/** Retries a create that failed on a unique constraint (P2002), e.g. a reference clash. */
export async function withUniqueRetry<T>(create: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await create();
    } catch (err) {
      const clash = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!clash || i >= attempts) throw err;
    }
  }
}

export const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

export const normalizeEmail = (email?: string | null) => (email ? email.trim().toLowerCase() : null);

/**
 * Normalises a Zambian phone number to international digits (2609XXXXXXXX) for duplicate matching.
 * Numbers in other formats are reduced to digits only.
 */
export function normalizePhone(phone?: string | null) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("260")) return digits;
  if (digits.startsWith("0") && digits.length === 10) return `260${digits.slice(1)}`;
  if (digits.length === 9) return `260${digits}`;
  return digits;
}

/** Decimal columns leave the API as strings so no precision is lost. */
export const money = (value: Prisma.Decimal | null | undefined) => (value == null ? null : value.toFixed(2));

export const page = (input: { page: number; pageSize: number }) => ({
  skip: (input.page - 1) * input.pageSize,
  take: input.pageSize,
});

export const fullName = (p: { firstName?: string | null; lastName?: string | null }) =>
  [p.firstName, p.lastName].filter(Boolean).join(" ").trim();
