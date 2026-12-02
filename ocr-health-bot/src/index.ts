import { decide, sendAlert, signatureOf, type AlertKind, type AlertState } from "./alert.ts";
import { evaluate } from "./checks.ts";
import { loadConfig, type Env } from "./config.ts";
import { renderPage } from "./page.ts";
import { checkUptime, loadLiveHealth, loadLiveJobs, sampleJobs } from "./source.ts";
import type { Job, Report } from "./types.ts";

const STATE_KEY = "alert-state";
const REPORT_KEY = "last-report";

interface RunResult {
  report: Report;
  notified: AlertKind | null;
  notifyError: string | null;
}

async function runCheck(env: Env, opts: { notify: boolean; persist?: boolean }): Promise<RunResult> {
  const cfg = loadConfig(env);
  const now = Date.now();
  const t = cfg.thresholds;
  const from = now - Math.max(t.windowMinutes, t.idleAlertMinutes) * 60_000;

  const jobsP: Promise<Job[] | { error: string }> =
    cfg.source === "sample"
      ? Promise.resolve(sampleJobs(from, now))
      : loadLiveJobs(cfg.live, from, now).then(
          (r) => r.jobs,
          (e: Error) => ({ error: e.message }),
        );
  const [jobs, health, uptime] = await Promise.all([
    jobsP,
    cfg.source === "live" ? loadLiveHealth(cfg.live) : Promise.resolve(null),
    Promise.all(cfg.uptimeUrls.map(checkUptime)),
  ]);

  const report = evaluate({ source: cfg.source, jobs, health, uptime, now }, t);

  const prevRaw = env.STATE ? await env.STATE.get(STATE_KEY) : null;
  const prev = prevRaw ? (JSON.parse(prevRaw) as AlertState) : null;
  const kind = decide(prev, report, cfg.remindMinutes, now);

  let notified: AlertKind | null = null;
  let notifyError: string | null = null;
  if (kind && opts.notify) {
    if (!cfg.webhookUrl) {
      notifyError = "ALERT_WEBHOOK_URL is not set";
    } else {
      try {
        await sendAlert(cfg.webhookUrl, cfg.alertFormat, report, kind, cfg.dashboardUrl);
        notified = kind;
      } catch (e) {
        notifyError = (e as Error).message;
      }
    }
  }

  if (env.STATE && opts.persist !== false) {
    // Only move the alert state forward when the alert actually went out, so a failed post retries next run.
    const next: AlertState = notified
      ? { level: report.level, signature: signatureOf(report), notifiedAt: now }
      : kind === null && !prev
        ? { level: report.level, signature: signatureOf(report), notifiedAt: null }
        : (prev ?? { level: "ok", signature: "", notifiedAt: null });
    await Promise.all([
      JSON.stringify(next) !== prevRaw ? env.STATE.put(STATE_KEY, JSON.stringify(next)) : Promise.resolve(),
      env.STATE.put(REPORT_KEY, JSON.stringify({ ...report, notified, notifyError })),
    ]);
  }

  console.log(JSON.stringify({ level: report.level, findings: report.findings.length, jobs: report.totals.jobs, notified, notifyError }));
  return { report, notified, notifyError };
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

async function authorised(req: Request, env: Env): Promise<boolean> {
  // Trim: secrets piped in from a Windows shell can carry a trailing CR/LF or BOM.
  const expected = (env.ADMIN_TOKEN ?? "").replace(/^﻿/, "").trim();
  if (!expected) return false;
  const given = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runCheck(env, { notify: true }).then(() => undefined));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") {
      return json({ service: "dira-ocr-health-bot", ok: true });
    }

    // Demo page: a fresh check rendered as HTML. Public only in sample mode, so real OCR figures never are.
    if (url.pathname === "/" && req.method === "GET") {
      const cfg = loadConfig(env);
      if (cfg.source !== "sample") return json({ service: "dira-ocr-health-bot", ok: true });
      const { report } = await runCheck(env, { notify: false, persist: false });
      return new Response(renderPage(report, cfg.dashboardUrl), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (url.pathname === "/status" && req.method === "GET") {
      if (!(await authorised(req, env))) return json({ error: "unauthorised" }, 401);
      const last = env.STATE ? await env.STATE.get(REPORT_KEY) : null;
      return last
        ? new Response(last, { headers: { "Content-Type": "application/json" } })
        : json({ error: "no report stored yet (needs the STATE KV binding and one run)" }, 404);
    }

    if (url.pathname === "/run" && req.method === "POST") {
      if (!(await authorised(req, env))) return json({ error: "unauthorised" }, 401);
      try {
        return json(await runCheck(env, { notify: url.searchParams.get("notify") !== "0" }));
      } catch (e) {
        return json({ error: (e as Error).message }, 500);
      }
    }

    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
