import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";

// Identity numbers are encrypted at rest (AES-256-GCM) and matched for duplicates by a keyed hash,
// so the database never holds a plaintext or an unkeyed (dictionary-attackable) hash.
const encryptionKey = Buffer.from(env.IDENTIFIER_ENCRYPTION_KEY, "hex");
const hmacKey = Buffer.from(env.IDENTIFIER_HMAC_KEY, "hex");

/** Uppercase, strip spaces, slashes and dashes: "123456/10/1" and "123456101" match. */
export const normalizeIdentifier = (value: string) => value.toUpperCase().replace(/[\s/\-.]/g, "");

export function encryptIdentifier(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString("base64")).join(":");
}

export function decryptIdentifier(encryptedValue: string) {
  const [iv, tag, ciphertext] = encryptedValue.split(":").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !ciphertext) throw new Error("Malformed encrypted identifier");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function identifierLookupHash(type: string, value: string) {
  return createHmac("sha256", hmacKey).update(`${type}:${normalizeIdentifier(value)}`).digest("hex");
}

/** "••••6101" — only the last four characters are ever shown without an explicit reveal. */
export function maskIdentifier(encryptedValue: string) {
  try {
    const plain = decryptIdentifier(encryptedValue);
    return `••••${plain.slice(-4)}`;
  } catch {
    return "••••";
  }
}
