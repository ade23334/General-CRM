import { z } from "zod";

/** Channels the omnichannel module sends and receives on. */
export const MESSAGING_CHANNELS = ["SMS", "WHATSAPP"] as const;
export type MessagingChannel = (typeof MESSAGING_CHANNELS)[number];
export const messagingChannelSchema = z.enum(MESSAGING_CHANNELS);

export const CHANNEL_LABELS: Record<MessagingChannel, string> = { SMS: "SMS", WHATSAPP: "WhatsApp" };

/** Keywords that opt an address out of (or back into) messages when received inbound. */
export const OPT_OUT_KEYWORDS = ["STOP", "UNSUBSCRIBE", "OPTOUT", "OPT OUT", "QUIT", "END", "CANCEL"];
export const OPT_IN_KEYWORDS = ["START", "SUBSCRIBE", "OPTIN", "OPT IN", "YES"];

/**
 * Normalises a phone number to international digits without "+" (2609XXXXXXXX), defaulting to Zambia.
 * Returns null when it can't be a valid number.
 */
export function normalizeMsisdn(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = input.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) digits = `260${digits.slice(1)}`;
  else if (digits.length === 9 && /^[79]/.test(digits)) digits = `260${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

/** "260971234567" → "+260 97 123 4567" for display. */
export function formatMsisdn(digits: string) {
  if (/^260\d{9}$/.test(digits)) return `+260 ${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  return `+${digits}`;
}

// ---- SMS segments ----

// GSM 03.38 basic set; characters in the extension set count double.
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€\f";

export interface SmsSegmentInfo {
  encoding: "GSM-7" | "UCS-2";
  characters: number;
  segments: number;
  perSegment: number;
  remainingInSegment: number;
}

/** Counts billable SMS parts the way carriers do (160/153 for GSM-7, 70/67 for Unicode). */
export function smsSegments(text: string): SmsSegmentInfo {
  let gsmUnits = 0;
  let unicode = false;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) gsmUnits += 1;
    else if (GSM_EXTENDED.includes(ch)) gsmUnits += 2;
    else {
      unicode = true;
      break;
    }
  }
  if (unicode) {
    const units = [...text].reduce((n, ch) => n + (ch.codePointAt(0)! > 0xffff ? 2 : 1), 0);
    const per = units <= 70 ? 70 : 67;
    const segments = Math.max(1, Math.ceil(units / per));
    return { encoding: "UCS-2", characters: units, segments, perSegment: per, remainingInSegment: segments * per - units };
  }
  const per = gsmUnits <= 160 ? 160 : 153;
  const segments = Math.max(1, Math.ceil(gsmUnits / per));
  return { encoding: "GSM-7", characters: gsmUnits, segments, perSegment: per, remainingInSegment: segments * per - gsmUnits };
}

// ---- Templates ----

/** Variables available in message templates and bulk messages. */
export const TEMPLATE_VARIABLES = {
  first_name: "Recipient's first name",
  last_name: "Recipient's last name",
  full_name: "Recipient's full name (or business name)",
  reference: "Customer or lead reference",
  branch: "Branch name",
  branch_phone: "Branch phone number",
  officer: "Assigned officer's name",
  institution: "Institution name",
} as const;
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type TemplateValues = Partial<Record<TemplateVariable, string | null | undefined>>;

const VARIABLE_PATTERN = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Variables used in a template body. */
export const templateVariables = (body: string) => [...new Set([...body.matchAll(VARIABLE_PATTERN)].map((m) => m[1]!))];

/** Unknown variables in a template body (typos), for validation. */
export const unknownTemplateVariables = (body: string) => templateVariables(body).filter((v) => !(v in TEMPLATE_VARIABLES));

/** Fills {{variables}}; missing values become an empty string. */
export function renderTemplate(body: string, values: TemplateValues) {
  return body
    .replace(VARIABLE_PATTERN, (_, name: string) => (values[name as TemplateVariable] ?? "").toString())
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

// ---- Bulk audience ----

/** Who a broadcast goes to. Evaluated when the broadcast starts, within the sender's branch scope. */
export const audienceSchema = z.object({
  source: z.enum(["CUSTOMERS", "LEADS"]),
  branchIds: z.array(z.string().uuid()).max(50).default([]),
  customerStatuses: z.array(z.enum(["PROSPECT", "ACTIVE", "DORMANT", "INACTIVE", "RESTRICTED"])).max(10).default([]),
  customerTypes: z.array(z.enum(["INDIVIDUAL", "BUSINESS"])).max(2).default([]),
  tagIds: z.array(z.string().uuid()).max(20).default([]),
  /** Customers with an overdue amount on any LMS loan snapshot. */
  hasOverdueLoan: z.boolean().optional(),
  leadStatuses: z.array(z.enum(["NEW", "CONTACTED", "INTERESTED", "QUALIFICATION", "QUALIFIED"])).max(10).default([]),
  serviceIds: z.array(z.string().uuid()).max(20).default([]),
  /** Upload-style list of extra numbers, one per line. */
  extraNumbers: z.array(z.string().trim().max(20)).max(5000).default([]),
});
export type Audience = z.infer<typeof audienceSchema>;

// ---- Inbox (conversations, sending, templates, consent) ----

const optionalUuid = z
  .union([z.string().uuid(), z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

export const SMS_MAX_SEGMENTS = 6;
export const WHATSAPP_MAX_CHARS = 4096;
export const WHATSAPP_WINDOW_HOURS = 24;

export const conversationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  search: z.string().trim().max(100).optional(),
  channel: messagingChannelSchema.optional(),
  status: z.enum(["OPEN", "CLOSED", "ALL"]).default("OPEN"),
  assigned: z.enum(["any", "me", "unassigned"]).default("any"),
  unreadOnly: z.boolean().default(false),
});

export const conversationMessagesQuerySchema = z.object({
  conversationId: z.string().uuid(),
  /** Message id to continue from (older messages). */
  cursor: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).default(40),
});

export const conversationAssignSchema = z.object({ id: z.string().uuid(), userId: z.string().uuid().nullable() });
export const conversationStatusSchema = z.object({ id: z.string().uuid(), status: z.enum(["OPEN", "CLOSED"]) });
export const conversationLinkSchema = z
  .object({ id: z.string().uuid(), customerId: optionalUuid, leadId: optionalUuid })
  .refine((v) => !!v.customerId !== !!v.leadId, { message: "Choose one customer or lead", path: ["customerId"] });

export const sendMessageSchema = z
  .object({
    /** Reply in an existing conversation… */
    conversationId: optionalUuid,
    /** …or start one. */
    channel: messagingChannelSchema.optional(),
    to: z.string().trim().max(30).optional(),
    customerId: optionalUuid,
    leadId: optionalUuid,
    body: z.string().max(WHATSAPP_MAX_CHARS).optional(),
    templateId: optionalUuid,
    /** Confirms sending a service message to a number that has opted out. */
    acknowledgeOptOut: z.boolean().default(false),
  })
  .refine((v) => !!v.conversationId || (!!v.channel && !!v.to), { message: "Choose a conversation or a channel and number", path: ["to"] })
  .refine((v) => !!v.templateId || !!v.body?.trim(), { message: "Write a message or choose a template", path: ["body"] });
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const contactMessagesQuerySchema = z
  .object({ customerId: optionalUuid, leadId: optionalUuid })
  .refine((v) => !!v.customerId !== !!v.leadId, { message: "Choose one customer or lead" });

export const TEMPLATE_CATEGORIES = ["TRANSACTIONAL", "REMINDER", "MARKETING"] as const;
export const templateCategorySchema = z.enum(TEMPLATE_CATEGORIES);
export const TEMPLATE_CATEGORY_LABELS: Record<(typeof TEMPLATE_CATEGORIES)[number], string> = {
  TRANSACTIONAL: "Service",
  REMINDER: "Reminder",
  MARKETING: "Marketing",
};

const templateFields = {
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "")),
  name: z.string().trim().min(2).max(80),
  channel: messagingChannelSchema,
  category: templateCategorySchema,
  body: z
    .string()
    .trim()
    .min(1, "Write the message")
    .max(WHATSAPP_MAX_CHARS)
    .superRefine((b, ctx) => {
      const unknown = unknownTemplateVariables(b);
      if (unknown.length) ctx.addIssue({ code: "custom", message: `Unknown variable: ${unknown.join(", ")}` });
    }),
  whatsappTemplateName: z
    .string()
    .trim()
    .max(512)
    .optional()
    .transform((s) => (s ? s : undefined)),
  whatsappLanguage: z
    .string()
    .trim()
    .max(15)
    .optional()
    .transform((s) => (s ? s : undefined)),
};
const whatsappNeedsName = (v: { channel: string; whatsappTemplateName?: string }) => v.channel !== "WHATSAPP" || !!v.whatsappTemplateName;
export const templateCreateSchema = z
  .object(templateFields)
  .refine(whatsappNeedsName, { message: "Enter the template name approved by Meta", path: ["whatsappTemplateName"] });
export const templateUpdateSchema = z
  .object({ id: z.string().uuid(), ...templateFields })
  .refine(whatsappNeedsName, { message: "Enter the template name approved by Meta", path: ["whatsappTemplateName"] });
export const templateListQuerySchema = z.object({
  channel: messagingChannelSchema.optional(),
  includeInactive: z.boolean().default(false),
});
export const templatePreviewSchema = z.object({ body: z.string().max(WHATSAPP_MAX_CHARS), channel: messagingChannelSchema });

/** Sample values for template previews. */
export const SAMPLE_TEMPLATE_VALUES: Record<TemplateVariable, string> = {
  first_name: "Chanda",
  last_name: "Mwale",
  full_name: "Chanda Mwale",
  reference: "CUST-2610-7KX3QM",
  branch: "Kitwe",
  branch_phone: "0767395048",
  officer: "Sarah Phiri",
  institution: "Your institution",
};

export const consentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(30).optional(),
  status: z.enum(["OPTED_OUT", "OPTED_IN", "ALL"]).default("OPTED_OUT"),
  channel: messagingChannelSchema.optional(),
});
export const consentSetSchema = z.object({
  channel: messagingChannelSchema,
  address: z.string().trim().min(7).max(30),
  status: z.enum(["OPTED_IN", "OPTED_OUT"]),
  reason: z.string().trim().min(3, "Give a reason").max(300),
});

export const simulateInboundSchema = z.object({
  channel: messagingChannelSchema,
  from: z.string().trim().min(7).max(30),
  body: z.string().trim().min(1).max(1000),
});
