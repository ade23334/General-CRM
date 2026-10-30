import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";

/**
 * Channel provider adapters. Each turns "send this text to this number" into a provider API call.
 * The dispatcher handles queueing, retries and status; providers only send.
 */

export interface SendRequest {
  to: string; // international digits, e.g. 260971234567
  body: string;
  /** WhatsApp only: send a Meta-approved template instead of free text. */
  whatsappTemplate?: { name: string; language: string; parameters: string[] };
}

export interface SendResult {
  providerMessageId: string;
}

/** `permanent` errors are not retried (invalid number, blocked, outside WhatsApp window...). */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
  }
}

export interface ChannelProvider {
  /** Stored on each message so delivery reports can be matched back. */
  readonly name: string;
  readonly channel: "SMS" | "WHATSAPP";
  readonly live: boolean;
  send(req: SendRequest): Promise<SendResult>;
}

type StatusCallback = (provider: string, providerMessageId: string, status: "DELIVERED" | "FAILED" | "READ", error?: string) => void;
let simulateStatus: StatusCallback | undefined;
/** The sandbox reports simulated delivery through this callback (wired up by the messaging service). */
export const onSandboxStatus = (cb: StatusCallback) => {
  simulateStatus = cb;
};

/** Development provider: never sends anything. Numbers ending in 000 fail; others are "delivered" after a few seconds. */
class SandboxProvider implements ChannelProvider {
  readonly live = false;
  constructor(readonly channel: "SMS" | "WHATSAPP") {}
  get name() {
    return `sandbox-${this.channel.toLowerCase()}`;
  }
  async send(req: SendRequest): Promise<SendResult> {
    if (req.to.endsWith("000")) throw new ProviderError("Sandbox: number rejected (numbers ending in 000 always fail)", true);
    const providerMessageId = `sbx_${randomUUID()}`;
    setTimeout(() => simulateStatus?.(this.name, providerMessageId, "DELIVERED"), 3000).unref();
    if (this.channel === "WHATSAPP") setTimeout(() => simulateStatus?.(this.name, providerMessageId, "READ"), 8000).unref();
    return { providerMessageId };
  }
}

/** Africa's Talking bulk SMS API. https://developers.africastalking.com/docs/sms/sending */
class AfricasTalkingProvider implements ChannelProvider {
  readonly name = "africastalking";
  readonly channel = "SMS" as const;
  readonly live = true;
  private readonly url =
    env.AT_USE_SANDBOX_API === "true" ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging";

  async send(req: SendRequest): Promise<SendResult> {
    const form = new URLSearchParams({ username: env.AT_USERNAME!, to: `+${req.to}`, message: req.body });
    if (env.AT_SENDER_ID) form.set("from", env.AT_SENDER_ID);
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: "POST",
        headers: { apiKey: env.AT_API_KEY!, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new ProviderError(`Africa's Talking unreachable: ${(err as Error).message}`, false);
    }
    if (res.status === 401) throw new ProviderError("Africa's Talking rejected the API key", false);
    if (!res.ok) throw new ProviderError(`Africa's Talking HTTP ${res.status}`, res.status < 500 && res.status !== 429);
    const data = (await res.json()) as { SMSMessageData?: { Recipients?: { statusCode: number; status: string; messageId: string }[] } };
    const r = data.SMSMessageData?.Recipients?.[0];
    if (!r) throw new ProviderError("Africa's Talking returned no recipient result", false);
    // 100 Processed, 101 Sent, 102 Queued are accepted; 401/403/406 etc. are permanent for this number.
    if ([100, 101, 102].includes(r.statusCode)) return { providerMessageId: r.messageId };
    const permanent = [401, 402, 403, 404, 406, 407].includes(r.statusCode);
    throw new ProviderError(`Africa's Talking: ${r.status} (${r.statusCode})`, permanent);
  }
}

/** WhatsApp Cloud API. https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages */
class MetaWhatsAppProvider implements ChannelProvider {
  readonly name = "meta-whatsapp";
  readonly channel = "WHATSAPP" as const;
  readonly live = true;

  async send(req: SendRequest): Promise<SendResult> {
    const payload = req.whatsappTemplate
      ? {
          messaging_product: "whatsapp",
          to: req.to,
          type: "template",
          template: {
            name: req.whatsappTemplate.name,
            language: { code: req.whatsappTemplate.language },
            components: req.whatsappTemplate.parameters.length
              ? [{ type: "body", parameters: req.whatsappTemplate.parameters.map((text) => ({ type: "text", text })) }]
              : [],
          },
        }
      : { messaging_product: "whatsapp", to: req.to, type: "text", text: { body: req.body, preview_url: false } };

    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new ProviderError(`WhatsApp unreachable: ${(err as Error).message}`, false);
    }
    const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    if (res.ok && data.messages?.[0]?.id) return { providerMessageId: data.messages[0].id };
    const code = data.error?.code;
    // 131047: outside the 24h window; 131026: undeliverable; 131051: unsupported type; 132xxx: template problems.
    const permanent = code === 131047 || code === 131026 || code === 131051 || (code !== undefined && code >= 132000 && code < 133000) || res.status === 400;
    throw new ProviderError(`WhatsApp: ${data.error?.message ?? `HTTP ${res.status}`}${code ? ` (${code})` : ""}`, permanent);
  }
}

const smsProvider: ChannelProvider = env.COMMS_SMS_PROVIDER === "africastalking" ? new AfricasTalkingProvider() : new SandboxProvider("SMS");
const whatsappProvider: ChannelProvider = env.COMMS_WHATSAPP_PROVIDER === "meta" ? new MetaWhatsAppProvider() : new SandboxProvider("WHATSAPP");

export function providerFor(channel: string): ChannelProvider {
  if (channel === "SMS") return smsProvider;
  if (channel === "WHATSAPP") return whatsappProvider;
  throw new ProviderError(`No provider for channel ${channel}`, true);
}

/** Safe-to-show status of the configured providers (no secrets). */
export function providerStatus() {
  return [
    { channel: "SMS" as const, provider: smsProvider.name, live: smsProvider.live, senderId: env.AT_SENDER_ID ?? null },
    { channel: "WHATSAPP" as const, provider: whatsappProvider.name, live: whatsappProvider.live, senderId: env.WHATSAPP_PHONE_NUMBER_ID ? "configured" : null },
  ];
}
