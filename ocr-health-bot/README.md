# DIRA OCR health bot

A Cloudflare Worker that checks DIRA's OCR service every 15 minutes and posts to a chat channel
(Slack, Google Chat, Discord or any JSON webhook) when something is wrong, and again when it recovers.
It runs on Cloudflare, separately from DIRA on Vercel, so it still reports when DIRA itself is down.

## What it checks

Each run looks at the last `WINDOW_MINUTES` (default 60) of OCR jobs:

| Check | Level | Default threshold |
|---|---|---|
| OCR job data can't be loaded | critical | any error |
| Failure rate | warn / critical | 10% / 25% (needs at least 5 jobs) |
| Last N jobs all failed | critical | 5 in a row |
| One module failing | critical | 25% of that module's jobs |
| Manual-review share | warn | 30% |
| Slow jobs (p95 duration) | warn | 30 s |
| No jobs during working hours | warn | off (`IDLE_ALERT_MINUTES`) |
| OCR health endpoint says degraded / down | warn / critical | if `HEALTH_PATH` is set |
| Site unreachable / slow (`UPTIME_URLS`) | critical / warn | HTTP ≥ 400 / 5 s |

The bot posts a new problem once, then reminds every `REMIND_MINUTES` (120) while it lasts, and posts
again when it clears. That deduplication needs the `STATE` KV namespace.

## Data source: sample vs live

`SOURCE = "sample"` (the default) generates made-up OCR jobs, and every alert says **SAMPLE DATA**.
The uptime checks are always real.

DIRA doesn't have the OCR endpoints yet. `https://crmrdg.vercel.app/api/ocr/jobs` and `/api/ocr/health`
both return 404. Once DIRA exposes OCR jobs to a server-side caller using a token, not a browser
session cookie:

1. Set `SOURCE = "live"`, `DIRA_BASE_URL`, `JOBS_PATH` and, optionally, `HEALTH_PATH` in `wrangler.toml`.
2. If the field or status names differ, set `FIELD_MAP` / `STATUS_MAP`, e.g.
   `FIELD_MAP = '{"startedAt":"created_at","status":"state"}'`, `STATUS_MAP = '{"REJECTED":"failed"}'`.
3. `npx wrangler secret put DIRA_API_TOKEN`. By default it's sent as `Authorization: Bearer <token>`;
   change `DIRA_AUTH_HEADER` to send it in a different header.

The bot expects the endpoint to return a JSON list of jobs (or an object holding the list under
`LIST_PROPERTY`). Each job looks like this:
`{ id, reference, module, status, startedAt (ISO or epoch ms), durationMs, errorCategory, retryStatus }`.
This is the same shape the OCR Health dashboard uses.

## Deploy

```sh
cd ocr-health-bot
npm install
npx wrangler login                       # opens a browser, once
npx wrangler kv namespace create STATE   # paste the id into wrangler.toml and uncomment the block
npx wrangler secret put ALERT_WEBHOOK_URL
npx wrangler secret put ADMIN_TOKEN      # any long random string
npm run deploy
```

Cron triggers are included in Cloudflare's free plan.

## Use

```sh
# Run a check now (add ?notify=0 to skip posting)
curl -X POST https://dira-ocr-health-bot.<your-subdomain>.workers.dev/run -H "Authorization: Bearer $ADMIN_TOKEN"
# The latest stored report
curl https://dira-ocr-health-bot.<your-subdomain>.workers.dev/status -H "Authorization: Bearer $ADMIN_TOKEN"
# Logs
npx wrangler tail
```

`/run` and `/status` stay locked if `ADMIN_TOKEN` isn't set.

## Develop

```sh
cp .dev.vars.example .dev.vars
npm run dev        # then: curl -X POST localhost:8787/run?notify=0 -H "Authorization: Bearer local-dev-token"
npm test
npm run typecheck
```
