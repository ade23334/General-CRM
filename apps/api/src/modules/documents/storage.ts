import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";

/**
 * Where document files live. The database keeps only metadata; files are stored under
 * `org/<organizationId>/documents/<documentId>` and never under the uploaded file name.
 * See docs/architecture.md §5.2.
 */
export interface StorageDriver {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /** A link that downloads the file for `ttlSeconds`, without a session. */
  signedGetUrl(key: string, opts: { documentId: string; filename: string; contentType: string; ttlSeconds: number }): Promise<string>;
}

export const documentStorageKey = (organizationId: string, documentId: string) => `org/${organizationId}/documents/${documentId}`;

/** Download name safe for a Content-Disposition header (ASCII fallback plus RFC 5987 UTF-8 form). */
export function contentDisposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

// ---------------------------------------------------------------------------
// Local driver (development only; refused in production by config/env.ts)
// ---------------------------------------------------------------------------

const KEY_PATTERN = /^org\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}$/i;
// Separate from the identifier-hash use of the same key material.
const signingKey = createHash("sha256").update(`mfcrm-document-download:${env.IDENTIFIER_HMAC_KEY}`).digest();

/** Signature over the document id and expiry, for /api/documents/file/:id. */
export function localDownloadSignature(documentId: string, exp: number) {
  return createHmac("sha256", signingKey).update(`${documentId}.${exp}`).digest("base64url");
}

export function verifyLocalDownload(documentId: string, exp: number, sig: string) {
  if (!Number.isInteger(exp) || exp * 1000 < Date.now()) return false;
  const expected = Buffer.from(localDownloadSignature(documentId, exp));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

class LocalStorage implements StorageDriver {
  private root = path.resolve(env.STORAGE_LOCAL_DIR);

  private file(key: string) {
    if (!KEY_PATTERN.test(key)) throw new Error("Invalid storage key");
    return path.join(this.root, ...key.split("/"));
  }
  async put(key: string, body: Buffer) {
    const file = this.file(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, { flag: "wx" });
  }
  get(key: string) {
    return readFile(this.file(key));
  }
  async delete(key: string) {
    await rm(this.file(key), { force: true });
  }
  async signedGetUrl(_key: string, opts: { documentId: string; ttlSeconds: number }) {
    const exp = Math.floor(Date.now() / 1000) + opts.ttlSeconds;
    return `/api/documents/file/${opts.documentId}?exp=${exp}&sig=${localDownloadSignature(opts.documentId, exp)}`;
  }
}

// ---------------------------------------------------------------------------
// S3-compatible driver (AWS S3, Cloudflare R2, MinIO), AWS Signature Version 4
// ---------------------------------------------------------------------------

const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

class S3Storage implements StorageDriver {
  private bucket = env.S3_BUCKET!;
  private region = env.S3_REGION!;
  private accessKey = env.S3_ACCESS_KEY_ID!;
  private secretKey = env.S3_SECRET_ACCESS_KEY!;
  private isAws = !env.S3_ENDPOINT;

  /** Virtual-hosted URLs on AWS; path-style for custom endpoints (R2, MinIO). */
  private url(key: string) {
    const encodedKey = key.split("/").map(rfc3986).join("/");
    if (this.isAws) return new URL(`https://${this.bucket}.s3.${this.region}.amazonaws.com/${encodedKey}`);
    return new URL(`${env.S3_ENDPOINT!.replace(/\/+$/, "")}/${this.bucket}/${encodedKey}`);
  }

  private sign(method: string, url: URL, headers: Record<string, string>, query: Record<string, string>, payloadHash: string, now: Date) {
    const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const day = amzDate.slice(0, 8);
    const scope = `${day}/${this.region}/s3/aws4_request`;
    const all: Record<string, string> = { ...headers, host: url.host };
    const names = Object.keys(all).map((h) => h.toLowerCase()).sort();
    const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), v.trim()]));
    const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join("");
    const signedHeaders = names.join(";");
    const canonicalQuery = Object.keys(query)
      .sort()
      .map((k) => `${rfc3986(k)}=${rfc3986(query[k]!)}`)
      .join("&");
    const canonicalRequest = [method, url.pathname, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
    const key = hmac(hmac(hmac(hmac(`AWS4${this.secretKey}`, day), this.region), "s3"), "aws4_request");
    const signature = createHmac("sha256", key).update(stringToSign).digest("hex");
    return { amzDate, scope, signedHeaders, signature, canonicalQuery };
  }

  private async request(method: "PUT" | "GET" | "DELETE", key: string, body?: Buffer, contentType?: string) {
    const url = this.url(key);
    const payloadHash = sha256Hex(body ?? "");
    const headers: Record<string, string> = { "x-amz-content-sha256": payloadHash };
    if (contentType) headers["content-type"] = contentType;
    if (method === "PUT" && this.isAws) headers["x-amz-server-side-encryption"] = "AES256";
    const now = new Date();
    headers["x-amz-date"] = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const s = this.sign(method, url, headers, {}, payloadHash, now);
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${s.scope}, SignedHeaders=${s.signedHeaders}, Signature=${s.signature}`;
    const res = await fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(30_000) });
    if (!res.ok && !(method === "DELETE" && res.status === 404)) {
      throw new Error(`Storage ${method} failed with HTTP ${res.status}`);
    }
    return res;
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.request("PUT", key, body, contentType);
  }
  async get(key: string) {
    return Buffer.from(await (await this.request("GET", key)).arrayBuffer());
  }
  async delete(key: string) {
    await this.request("DELETE", key);
  }
  async signedGetUrl(key: string, opts: { filename: string; contentType: string; ttlSeconds: number }) {
    const url = this.url(key);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const query: Record<string, string> = {
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.accessKey}/${amzDate.slice(0, 8)}/${this.region}/s3/aws4_request`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(opts.ttlSeconds),
      "X-Amz-SignedHeaders": "host",
      "response-content-disposition": contentDisposition(opts.filename),
      "response-content-type": opts.contentType,
    };
    const s = this.sign("GET", url, {}, query, "UNSIGNED-PAYLOAD", now);
    return `${url.origin}${url.pathname}?${s.canonicalQuery}&X-Amz-Signature=${s.signature}`;
  }
}

export const storage: StorageDriver = env.STORAGE_DRIVER === "s3" ? new S3Storage() : new LocalStorage();
