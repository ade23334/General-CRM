import { z } from "zod";
import { idSchema, paginationQuerySchema } from "./common.js";

export const AUDIT_SEVERITIES = ["INFO", "WARNING", "HIGH", "CRITICAL"] as const;
export const auditSeveritySchema = z.enum(AUDIT_SEVERITIES);

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const auditListQuerySchema = paginationQuerySchema.extend({
  /** Prefix match, e.g. "lead." matches every lead action. */
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(100).optional(),
  entityId: z.string().trim().max(100).optional(),
  actorUserId: idSchema.optional(),
  severity: auditSeveritySchema.optional(),
  /** Inclusive dates (YYYY-MM-DD), interpreted in UTC. */
  from: dateOnly.optional(),
  to: dateOnly.optional(),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;
