export type JobStatus = "succeeded" | "failed" | "manual_review";

export interface Job {
  id: string;
  reference: string;
  module: string;
  status: JobStatus;
  /** Epoch ms. */
  startedAt: number;
  durationMs: number | null;
  errorCategory: string | null;
  retryStatus: string | null;
}

export type ServiceHealth = "operational" | "degraded" | "down" | "unknown";

export interface HealthReading {
  status: ServiceHealth;
  message: string | null;
}

export interface UptimeResult {
  url: string;
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  error: string | null;
}

export type Level = "ok" | "warn" | "critical";

export interface Finding {
  check: string;
  level: Exclude<Level, "ok">;
  message: string;
}

export interface Report {
  checkedAt: string;
  source: "live" | "sample";
  level: Level;
  windowMinutes: number;
  totals: { jobs: number; succeeded: number; failed: number; manualReview: number };
  failureRate: number | null;
  reviewRate: number | null;
  p95DurationMs: number | null;
  byModule: Record<string, { jobs: number; failed: number; manualReview: number }>;
  topErrors: { category: string; count: number }[];
  uptime: UptimeResult[];
  findings: Finding[];
  recentExceptions: Pick<Job, "reference" | "module" | "status" | "errorCategory" | "startedAt">[];
}
