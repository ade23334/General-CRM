import type { LiveSource } from "./config.ts";
import type { HealthReading, Job, JobStatus, UptimeResult } from "./types.ts";

const TIMEOUT_MS = 15_000;

/** Converts one raw DIRA row to a Job. Returns null for in-progress or unrecognised rows. */
export function normaliseJob(raw: Record<string, unknown>, live: LiveSource): Job | null {
  const f = live.fieldMap;
  const get = (key: string): unknown => raw[f[key] ?? key];
  const status = live.statusMap[String(get("status") ?? "").toLowerCase()] as JobStatus | undefined;
  if (status !== "succeeded" && status !== "failed" && status !== "manual_review") return null;
  const startedRaw = get("startedAt");
  const startedAt = typeof startedRaw === "number" ? startedRaw : Date.parse(String(startedRaw ?? ""));
  if (!Number.isFinite(startedAt)) return null;
  const duration = Number(get("durationMs"));
  const str = (key: string): string | null => {
    const v = get(key);
    return v === undefined || v === null || v === "" ? null : String(v);
  };
  return {
    id: str("id") ?? str("reference") ?? "",
    reference: str("reference") ?? str("id") ?? "—",
    module: str("module") ?? "Unspecified",
    status,
    startedAt,
    durationMs: get("durationMs") !== undefined && get("durationMs") !== null && Number.isFinite(duration) ? duration : null,
    errorCategory: str("errorCategory"),
    retryStatus: str("retryStatus"),
  };
}

async function fetchJson(url: string, live: LiveSource): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "dira-ocr-health-bot" };
  if (live.token) {
    headers[live.authHeader] = live.authHeader.toLowerCase() === "authorization" ? `Bearer ${live.token}` : live.token;
  }
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new Error(`couldn't reach ${url}: ${(e as Error).message}`);
  }
  if (!res.ok) throw new Error(`${url} answered ${res.status} ${res.statusText}`.trim());
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) throw new Error(`${url} didn't return JSON (got "${type || "no content type"}")`);
  return res.json();
}

export async function loadLiveJobs(live: LiveSource, from: number, to: number): Promise<{ jobs: Job[]; skipped: number }> {
  if (!live.baseUrl) throw new Error("DIRA_BASE_URL is not set");
  const url =
    live.baseUrl +
    live.jobsPath
      .replace("{from}", encodeURIComponent(new Date(from).toISOString()))
      .replace("{to}", encodeURIComponent(new Date(to).toISOString()));
  const body = await fetchJson(url, live);
  const list = live.listProperty ? (body as Record<string, unknown>)?.[live.listProperty] : body;
  if (!Array.isArray(list)) throw new Error("the jobs response isn't a list (set LIST_PROPERTY)");
  const jobs = list
    .map((r) => (r && typeof r === "object" ? normaliseJob(r as Record<string, unknown>, live) : null))
    .filter((j): j is Job => j !== null);
  return { jobs, skipped: list.length - jobs.length };
}

export async function loadLiveHealth(live: LiveSource): Promise<HealthReading | null> {
  if (!live.healthPath) return null;
  try {
    const h = (await fetchJson(live.baseUrl + live.healthPath, live)) as Record<string, unknown>;
    const s = String(h?.status ?? "").toLowerCase();
    const status = ["operational", "ok", "up", "healthy"].includes(s)
      ? "operational"
      : ["degraded", "slow", "warning"].includes(s)
        ? "degraded"
        : ["down", "outage", "error", "unhealthy"].includes(s)
          ? "down"
          : "unknown";
    return { status, message: h?.message ? String(h.message) : null };
  } catch (e) {
    return { status: "unknown", message: `health endpoint failed: ${(e as Error).message}` };
  }
}

export async function checkUptime(url: string): Promise<UptimeResult> {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "dira-ocr-health-bot" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return { url, ok: res.status < 400, status: res.status, latencyMs: Date.now() - started, error: null };
  } catch (e) {
    return { url, ok: false, status: null, latencyMs: null, error: (e as Error).message };
  }
}

// ---- Sample data -------------------------------------------------------------------------------

const MODULES = ["Customer onboarding", "Loan application", "KYC refresh"];
const ERRORS = ["Blurry image", "Name doesn't match form", "NRC number unreadable", "Glare on document", "Timed out"];

/** Small deterministic PRNG so the same 5-minute slot always yields the same sample jobs. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Made-up jobs between `from` and `to`: busier in Zambian working hours, ~85% succeed. */
export function sampleJobs(from: number, to: number): Job[] {
  const SLOT = 5 * 60_000;
  const jobs: Job[] = [];
  for (let slot = Math.floor(from / SLOT) * SLOT; slot < to; slot += SLOT) {
    const r = rng(slot / SLOT);
    const zambiaHour = new Date(slot + 2 * 3_600_000).getUTCHours();
    const busy = zambiaHour >= 7 && zambiaHour < 18;
    const count = Math.floor(r() * (busy ? 4 : 1.3));
    for (let i = 0; i < count; i++) {
      const startedAt = slot + Math.floor(r() * SLOT);
      if (startedAt < from || startedAt > to) continue;
      const roll = r();
      const status: JobStatus = roll < 0.85 ? "succeeded" : roll < 0.95 ? "manual_review" : "failed";
      jobs.push({
        id: `S-${slot / SLOT}-${i}`,
        reference: `OCR-${String(Math.floor(r() * 900_000) + 100_000)}-${String(i).padStart(2, "0")}`,
        module: MODULES[Math.floor(r() * MODULES.length)]!,
        status,
        startedAt,
        durationMs: Math.round(1500 + r() * 6000 + (status === "failed" ? 8000 : 0)),
        errorCategory: status === "succeeded" ? null : ERRORS[Math.floor(r() * ERRORS.length)]!,
        retryStatus: status === "failed" ? "Retry scheduled" : status === "manual_review" ? "Waiting for review" : null,
      });
    }
  }
  return jobs.sort((a, b) => a.startedAt - b.startedAt);
}
