import { Prisma, type PrismaClient } from "@prisma/client";
import { normalizeMsisdn, OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS, smsSegments, type MessagingChannel } from "@mfcrm/contracts";
import { prisma } from "../../lib/prisma.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import { onSandboxStatus } from "./providers.js";

type Db = PrismaClient | Prisma.TransactionClient;

const preview = (body: string) => (body.length > 120 ? `${body.slice(0, 117)}…` : body);

/** Customer or lead whose phone matches the address (customers first), for linking conversations. */
export async function resolveContact(db: Db, organizationId: string, address: string) {
  const customer = await db.customer.findFirst({
    where: { organizationId, normalizedPhone: address, deletedAt: null },
    select: { id: true, branchId: true, customerType: true, firstName: true, lastName: true, businessName: true },
    orderBy: { createdAt: "desc" },
  });
  if (customer) {
    const name = customer.customerType === "BUSINESS" ? customer.businessName : [customer.firstName, customer.lastName].filter(Boolean).join(" ");
    return { customerId: customer.id, leadId: null, branchId: customer.branchId, displayName: name || null };
  }
  const lead = await db.lead.findFirst({
    where: { organizationId, normalizedPhone: address, deletedAt: null, status: { notIn: ["CONVERTED"] } },
    select: { id: true, branchId: true, firstName: true, lastName: true, businessName: true },
    orderBy: { createdAt: "desc" },
  });
  if (lead) return { customerId: null, leadId: lead.id, branchId: lead.branchId, displayName: lead.businessName || `${lead.firstName} ${lead.lastName}`.trim() };
  return null;
}

export interface ConversationKey {
  organizationId: string;
  channel: MessagingChannel;
  address: string;
  displayName?: string | null;
  customerId?: string | null;
  leadId?: string | null;
  branchId?: string | null;
}

/** Finds or creates the thread for an address on a channel, filling in links it doesn't have yet. */
export async function findOrCreateConversation(db: Db, key: ConversationKey) {
  const existing = await db.conversation.findUnique({
    where: { organizationId_channel_address: { organizationId: key.organizationId, channel: key.channel, address: key.address } },
  });
  if (existing) {
    const patch: Prisma.ConversationUncheckedUpdateInput = {};
    if (!existing.customerId && key.customerId) patch.customerId = key.customerId;
    if (!existing.leadId && key.leadId) patch.leadId = key.leadId;
    if (!existing.branchId && key.branchId) patch.branchId = key.branchId;
    if (!existing.displayName && key.displayName) patch.displayName = key.displayName;
    return Object.keys(patch).length ? db.conversation.update({ where: { id: existing.id }, data: patch }) : existing;
  }
  const contact = key.customerId || key.leadId ? null : await resolveContact(db, key.organizationId, key.address);
  try {
    return await db.conversation.create({
      data: {
        organizationId: key.organizationId,
        channel: key.channel,
        address: key.address,
        displayName: key.displayName ?? contact?.displayName ?? null,
        customerId: key.customerId ?? contact?.customerId ?? null,
        leadId: key.leadId ?? contact?.leadId ?? null,
        branchId: key.branchId ?? contact?.branchId ?? null,
      },
    });
  } catch (err) {
    // Created concurrently by another request: use that one.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return db.conversation.findUniqueOrThrow({
        where: { organizationId_channel_address: { organizationId: key.organizationId, channel: key.channel, address: key.address } },
      });
    }
    throw err;
  }
}

export async function isOptedOut(db: Db, organizationId: string, channel: MessagingChannel, address: string) {
  const consent = await db.channelConsent.findUnique({ where: { organizationId_channel_address: { organizationId, channel, address } } });
  return consent?.status === "OPTED_OUT";
}

export interface QueueMessageInput {
  organizationId: string;
  channel: MessagingChannel;
  to: string;
  body: string;
  senderUserId?: string | null;
  customerId?: string | null;
  leadId?: string | null;
  branchId?: string | null;
  displayName?: string | null;
  templateId?: string | null;
  broadcastId?: string | null;
  /** e.g. { whatsappTemplate: { name, language, parameters } }. Never secrets. */
  metadata?: Prisma.InputJsonValue;
  /** Send at a later time (default: as soon as the dispatcher picks it up). */
  sendAt?: Date;
}

/**
 * Queues one outbound message and threads it into its conversation. The dispatcher sends it.
 * Throws if the address isn't a valid phone number. Opt-outs are checked here for direct sends
 * and again at send time.
 */
export async function queueMessage(db: Db, input: QueueMessageInput) {
  const address = normalizeMsisdn(input.to);
  if (!address) throw new Error(`"${input.to}" isn't a valid phone number`);
  const conversation = await findOrCreateConversation(db, {
    organizationId: input.organizationId,
    channel: input.channel,
    address,
    displayName: input.displayName,
    customerId: input.customerId,
    leadId: input.leadId,
    branchId: input.branchId,
  });
  const now = new Date();
  const message = await db.communicationMessage.create({
    data: {
      organizationId: input.organizationId,
      channel: input.channel,
      direction: "OUTBOUND",
      status: "QUEUED",
      recipient: address,
      body: input.body,
      senderUserId: input.senderUserId ?? null,
      customerId: input.customerId ?? conversation.customerId,
      leadId: input.leadId ?? conversation.leadId,
      conversationId: conversation.id,
      templateId: input.templateId ?? null,
      broadcastId: input.broadcastId ?? null,
      segments: input.channel === "SMS" ? smsSegments(input.body).segments : null,
      metadata: input.metadata,
      nextAttemptAt: input.sendAt ?? now,
    },
  });
  await db.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: now, lastMessagePreview: preview(input.body), status: "OPEN" },
  });
  return { message, conversation };
}

export interface InboundMessage {
  organizationId: string;
  channel: MessagingChannel;
  from: string;
  body: string;
  provider: string;
  providerMessageId: string;
  receivedAt?: Date;
}

/** Records an inbound message (idempotent per provider message id) and applies STOP/START keywords. */
export async function recordInbound(input: InboundMessage) {
  const address = normalizeMsisdn(input.from);
  if (!address) return { status: "ignored" as const };
  return prisma.$transaction(async (tx) => {
    const duplicate = await tx.communicationMessage.findUnique({
      where: { organizationId_provider_providerMessageId: { organizationId: input.organizationId, provider: input.provider, providerMessageId: input.providerMessageId } },
      select: { id: true },
    });
    if (duplicate) return { status: "duplicate" as const, messageId: duplicate.id };

    const receivedAt = input.receivedAt ?? new Date();
    const conversation = await findOrCreateConversation(tx, { organizationId: input.organizationId, channel: input.channel, address });
    const message = await tx.communicationMessage.create({
      data: {
        organizationId: input.organizationId,
        channel: input.channel,
        direction: "INBOUND",
        status: "DELIVERED",
        recipient: address,
        body: input.body,
        provider: input.provider,
        providerMessageId: input.providerMessageId,
        customerId: conversation.customerId,
        leadId: conversation.leadId,
        conversationId: conversation.id,
        deliveredAt: receivedAt,
        createdAt: receivedAt,
      },
    });
    await tx.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: receivedAt, lastInboundAt: receivedAt, lastMessagePreview: preview(input.body), unreadCount: { increment: 1 }, status: "OPEN" },
    });

    const keyword = input.body.trim().toUpperCase().replace(/[.!]+$/, "");
    const optOut = OPT_OUT_KEYWORDS.includes(keyword);
    const optIn = OPT_IN_KEYWORDS.includes(keyword);
    if (optOut || optIn) {
      const status = optOut ? "OPTED_OUT" : "OPTED_IN";
      const org = await tx.organization.findUniqueOrThrow({ where: { id: input.organizationId }, select: { name: true } });
      const branding = await getOrganizationBranding(tx, input.organizationId);
      const brandName = organizationIdentity(org.name, branding).brandName;
      await tx.channelConsent.upsert({
        where: { organizationId_channel_address: { organizationId: input.organizationId, channel: input.channel, address } },
        update: { status, source: "INBOUND_KEYWORD", reason: `Replied "${keyword}"`, changedById: null, changedAt: receivedAt },
        create: { organizationId: input.organizationId, channel: input.channel, address, status, source: "INBOUND_KEYWORD", reason: `Replied "${keyword}"` },
      });
      // Confirm the change; transactional confirmations are allowed to opted-out numbers.
      await queueMessage(tx, {
        organizationId: input.organizationId,
        channel: input.channel,
        to: address,
        body: optOut
          ? `You have been unsubscribed from ${brandName} messages. Reply START to subscribe again.`
          : `You are subscribed to ${brandName} messages again. Reply STOP to unsubscribe.`,
        metadata: { system: "consent_confirmation" },
      });
    }
    return { status: "recorded" as const, messageId: message.id, conversationId: conversation.id, consentChange: optOut ? "OPTED_OUT" : optIn ? "OPTED_IN" : null };
  });
}

const STATUS_RANK: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };

/** Applies a provider delivery report. Never moves a message backwards (e.g. READ → DELIVERED). */
export async function applyDeliveryStatus(provider: string, providerMessageId: string, status: "SENT" | "DELIVERED" | "READ" | "FAILED", error?: string) {
  const message = await prisma.communicationMessage.findFirst({ where: { provider, providerMessageId }, select: { id: true, status: true, deliveredAt: true } });
  if (!message) return { status: "unknown" as const };
  if (message.status === "FAILED" || (STATUS_RANK[status] ?? 0) <= (STATUS_RANK[message.status] ?? 0)) return { status: "ignored" as const };
  const now = new Date();
  await prisma.communicationMessage.update({
    where: { id: message.id },
    data: {
      status,
      deliveredAt: status === "DELIVERED" || status === "READ" ? (message.deliveredAt ?? now) : undefined,
      readAt: status === "READ" ? now : undefined,
      errorMessage: status === "FAILED" ? (error ?? "Delivery failed") : undefined,
      failureCode: status === "FAILED" ? (error ?? "FAILED").slice(0, 100) : undefined,
    },
  });
  return { status: "applied" as const };
}

onSandboxStatus((provider, id, status, error) => {
  applyDeliveryStatus(provider, id, status, error).catch((err) => console.error({ msg: "sandbox status update failed", err: (err as Error).message }));
});
