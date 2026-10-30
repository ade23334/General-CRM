import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FlaskConical } from "lucide-react";
import { Badge, Button, ErrorNotice, Field, Input, Panel, PanelHeader, Select, Spinner } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { ChannelIcon, channelLabel, useInvalidateOmni } from "./shared";

const PROVIDER_NAMES: Record<string, string> = {
  "sandbox-sms": "Sandbox (simulated)",
  "sandbox-whatsapp": "Sandbox (simulated)",
  africastalking: "Africa's Talking",
  "meta-whatsapp": "WhatsApp Cloud API (Meta)",
};

function SimulateInbound() {
  const trpc = useTRPC();
  const invalidate = useInvalidateOmni();
  const [form, setForm] = useState({ channel: "SMS" as "SMS" | "WHATSAPP", from: "", body: "" });
  const sim = useMutation(trpc.omnichannel.inbox.simulateInbound.mutationOptions({ onSuccess: () => (invalidate(), setForm((f) => ({ ...f, body: "" }))) }));
  return (
    <Panel>
      <PanelHeader title="Simulate an incoming message" description="Development only. Pretend a customer texted you, to try replies and STOP/START keywords." />
      <div className="grid gap-4 p-5 sm:grid-cols-[9rem_12rem_1fr_auto] sm:items-end">
        <Field label="Channel">
          <Select value={form.channel} onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value as "SMS" | "WHATSAPP" }))}>
            <option value="SMS">SMS</option>
            <option value="WHATSAPP">WhatsApp</option>
          </Select>
        </Field>
        <Field label="From">
          <Input value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} placeholder="0971234567" />
        </Field>
        <Field label="Message">
          <Input value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} placeholder="Hello, I'd like a loan / STOP" />
        </Field>
        <Button variant="secondary" loading={sim.isPending} disabled={!form.from || !form.body} onClick={() => sim.mutate(form)}>
          <FlaskConical className="size-4" aria-hidden /> Receive
        </Button>
      </div>
      {sim.data && (
        <p className="px-5 pb-4 text-sm text-positive">
          Received{sim.data.status === "recorded" && sim.data.consentChange ? ` — number ${sim.data.consentChange === "OPTED_OUT" ? "opted out" : "re-subscribed"}` : ""}. Check the Inbox.
        </p>
      )}
      <ErrorNotice error={sim.error} className="mx-5 mb-4" />
    </Panel>
  );
}

export default function ChannelsPage() {
  const trpc = useTRPC();
  const can = useCan();
  const channels = useQuery({ ...trpc.omnichannel.inbox.channels.queryOptions(), refetchInterval: 30_000 });

  if (channels.isPending) return <Spinner />;
  if (channels.isError) return <ErrorNotice error={channels.error} />;
  const d = channels.data;

  return (
    <div className="space-y-6">
      {d.sandbox && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>Sandbox mode — no real messages are sent.</strong> Sending and delivery are simulated (numbers ending in 000 always fail). Set the provider in the API's environment
            (COMMS_SMS_PROVIDER, COMMS_WHATSAPP_PROVIDER) to go live.
          </span>
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        {d.channels.map((c) => (
          <Panel key={c.channel}>
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex items-center gap-3">
                <ChannelIcon channel={c.channel} className="size-9" />
                <div>
                  <h2 className="font-semibold text-ink">{channelLabel(c.channel)}</h2>
                  <p className="text-sm text-ink-muted">{PROVIDER_NAMES[c.provider] ?? c.provider}</p>
                </div>
              </div>
              {c.live ? (
                <Badge tone="green">
                  <CheckCircle2 className="mr-1 size-3" aria-hidden /> Live
                </Badge>
              ) : (
                <Badge tone="amber">Sandbox</Badge>
              )}
            </div>
            <dl className="grid grid-cols-5 divide-x divide-line border-b border-line text-center">
              {(
                [
                  ["Queued", c.today.queued],
                  ["Sent", c.today.sent],
                  ["Delivered", c.today.delivered],
                  ["Failed", c.today.failed],
                  ["Received", c.today.inbound],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="px-2 py-3">
                  <dt className="text-[11px] uppercase tracking-wide text-ink-muted">{label}</dt>
                  <dd className={`mt-0.5 text-lg font-semibold ${label === "Failed" && n > 0 ? "text-danger" : "text-ink"}`}>{n}</dd>
                </div>
              ))}
            </dl>
            <div className="space-y-3 px-5 py-4 text-sm">
              <p className="text-xs text-ink-muted">Today</p>
              {c.channel === "SMS" && (
                <p>
                  <span className="text-ink-muted">Sender ID: </span>
                  <span className="font-medium text-ink">{c.senderId ?? "Provider default"}</span>
                </p>
              )}
              <div>
                <p className="mb-1 text-ink-muted">Give these callback URLs to the provider (prefix with the API's public address):</p>
                <ul className="space-y-1">
                  {c.webhooks.map((w) => (
                    <li key={w.path} className="rounded-md bg-surface px-2 py-1.5">
                      <span className="block text-[11px] text-ink-muted">{w.label}</span>
                      <code className="break-all text-xs text-ink">{w.path}</code>
                    </li>
                  ))}
                </ul>
                {c.channel === "SMS" && !d.tokenConfigured && <p className="mt-1 text-xs text-amber-700">Set OMNI_WEBHOOK_TOKEN before going live so callbacks can be verified.</p>}
              </div>
            </div>
          </Panel>
        ))}
      </div>
      {d.canSimulate && !import.meta.env.PROD && can("communications.manage") && <SimulateInbound />}
    </div>
  );
}
