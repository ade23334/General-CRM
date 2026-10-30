import type { Prisma } from "@prisma/client";
import type { SessionUser } from "../trpc/context.js";
import type { Context } from "../trpc/context.js";

type AuditClient = Pick<Prisma.TransactionClient, "auditEvent">;

export interface AuditInput {
  action: string; // e.g. "lead.created", "user.suspended"
  entityType: string; // e.g. "Lead"
  entityId?: string;
  severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  /** Safe values only: never secrets, passwords, tokens or full identity numbers. */
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Records an audit event for the signed-in user. Pass a transaction client as `db`
 * when the audited change happens in a transaction, so both commit or neither does.
 */
export function audit(
  ctx: Pick<Context, "req" | "correlationId"> & { user: SessionUser; prisma: Context["prisma"] },
  input: AuditInput,
  db: AuditClient = ctx.prisma,
) {
  return db.auditEvent.create({
    data: {
      organizationId: ctx.user.organizationId,
      actorUserId: ctx.user.id,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      severity: input.severity ?? "INFO",
      requestId: ctx.correlationId,
      ipAddress: ctx.req.ip,
      userAgent: ctx.req.get("user-agent")?.slice(0, 512),
      before: input.before,
      after: input.after,
      metadata: input.metadata,
    },
  });
}
