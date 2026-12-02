export interface Env {
  STATE?: KVNamespace;
  SOURCE?: string;
  DIRA_BASE_URL?: string;
  JOBS_PATH?: string;
  HEALTH_PATH?: string;
  DIRA_AUTH_HEADER?: string;
  DIRA_API_TOKEN?: string;
  LIST_PROPERTY?: string;
  FIELD_MAP?: string;
  STATUS_MAP?: string;
  UPTIME_URLS?: string;
  UPTIME_SLOW_MS?: string;
  WINDOW_MINUTES?: string;
  MIN_JOBS_FOR_RATES?: string;
  FAIL_RATE_WARN?: string;
  FAIL_RATE_CRITICAL?: string;
  REVIEW_RATE_WARN?: string;
  P95_DURATION_WARN_MS?: string;
  CONSECUTIVE_FAILURES_CRITICAL?: string;
  IDLE_ALERT_MINUTES?: string;
  ACTIVE_HOURS?: string;
  ALERT_FORMAT?: string;
  ALERT_WEBHOOK_URL?: string;
  REMIND_MINUTES?: string;
  DASHBOARD_URL?: string;
  ADMIN_TOKEN?: string;
}

export interface Thresholds {
  windowMinutes: number;
  minJobsForRates: number;
  failRateWarn: number;
  failRateCritical: number;
  reviewRateWarn: number;
  p95DurationWarnMs: number;
  consecutiveFailuresCritical: number;
  idleAlertMinutes: number;
  /** Zambia local hours [start, end). */
  activeHours: [number, number];
  uptimeSlowMs: number;
}

export interface LiveSource {
  baseUrl: string;
  jobsPath: string;
  healthPath: string;
  authHeader: string;
  token: string | undefined;
  listProperty: string;
  fieldMap: Record<string, string>;
  statusMap: Record<string, string>;
}

export interface Config {
  source: "live" | "sample";
  live: LiveSource;
  uptimeUrls: string[];
  thresholds: Thresholds;
  alertFormat: "slack" | "discord" | "generic";
  webhookUrl: string | undefined;
  remindMinutes: number;
  dashboardUrl: string;
}

const DEFAULT_FIELDS: Record<string, string> = {
  id: "id",
  reference: "reference",
  module: "module",
  status: "status",
  startedAt: "startedAt",
  durationMs: "durationMs",
  errorCategory: "errorCategory",
  retryStatus: "retryStatus",
};

const DEFAULT_STATUSES: Record<string, string> = {
  succeeded: "succeeded",
  success: "succeeded",
  completed: "succeeded",
  done: "succeeded",
  failed: "failed",
  failure: "failed",
  error: "failed",
  manual_review: "manual_review",
  review: "manual_review",
  pending_review: "manual_review",
  needs_review: "manual_review",
};

function num(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number, got "${value}"`);
  return n;
}

function json(value: string | undefined, name: string): Record<string, string> {
  if (!value || value.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${name} must be a JSON object`);
  return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v)]));
}

function hours(value: string | undefined): [number, number] {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(value ?? "07-18");
  if (!m) throw new Error(`ACTIVE_HOURS must look like "07-18", got "${value}"`);
  return [Number(m[1]), Number(m[2])];
}

export function loadConfig(env: Env): Config {
  const format = (env.ALERT_FORMAT ?? "slack").toLowerCase();
  if (format !== "slack" && format !== "discord" && format !== "generic") {
    throw new Error(`ALERT_FORMAT must be slack, discord or generic, got "${env.ALERT_FORMAT}"`);
  }
  const statusExtra = json(env.STATUS_MAP, "STATUS_MAP");
  return {
    source: env.SOURCE === "live" ? "live" : "sample",
    live: {
      baseUrl: (env.DIRA_BASE_URL ?? "").replace(/\/+$/, ""),
      jobsPath: env.JOBS_PATH ?? "/api/ocr/jobs?from={from}&to={to}",
      healthPath: env.HEALTH_PATH ?? "",
      authHeader: env.DIRA_AUTH_HEADER || "Authorization",
      token: env.DIRA_API_TOKEN || undefined,
      listProperty: env.LIST_PROPERTY ?? "",
      fieldMap: { ...DEFAULT_FIELDS, ...json(env.FIELD_MAP, "FIELD_MAP") },
      statusMap: {
        ...DEFAULT_STATUSES,
        ...Object.fromEntries(Object.entries(statusExtra).map(([k, v]) => [k.toLowerCase(), v])),
      },
    },
    uptimeUrls: (env.UPTIME_URLS ?? "").split(",").map((u) => u.trim()).filter(Boolean),
    thresholds: {
      windowMinutes: num(env.WINDOW_MINUTES, 60, "WINDOW_MINUTES") || 60,
      minJobsForRates: num(env.MIN_JOBS_FOR_RATES, 5, "MIN_JOBS_FOR_RATES"),
      failRateWarn: num(env.FAIL_RATE_WARN, 0.1, "FAIL_RATE_WARN"),
      failRateCritical: num(env.FAIL_RATE_CRITICAL, 0.25, "FAIL_RATE_CRITICAL"),
      reviewRateWarn: num(env.REVIEW_RATE_WARN, 0.3, "REVIEW_RATE_WARN"),
      p95DurationWarnMs: num(env.P95_DURATION_WARN_MS, 30_000, "P95_DURATION_WARN_MS"),
      consecutiveFailuresCritical: num(env.CONSECUTIVE_FAILURES_CRITICAL, 5, "CONSECUTIVE_FAILURES_CRITICAL"),
      idleAlertMinutes: num(env.IDLE_ALERT_MINUTES, 0, "IDLE_ALERT_MINUTES"),
      activeHours: hours(env.ACTIVE_HOURS),
      uptimeSlowMs: num(env.UPTIME_SLOW_MS, 5000, "UPTIME_SLOW_MS"),
    },
    alertFormat: format,
    webhookUrl: env.ALERT_WEBHOOK_URL || undefined,
    remindMinutes: num(env.REMIND_MINUTES, 120, "REMIND_MINUTES"),
    dashboardUrl: env.DASHBOARD_URL ?? "",
  };
}
