-- Audit events are append-only: reject any UPDATE, DELETE or TRUNCATE on core."AuditEvent".
-- Prisma cannot express this, so it lives in a hand-written migration.

CREATE OR REPLACE FUNCTION core.reject_audit_event_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'core."AuditEvent" is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_event_no_update_delete
  BEFORE UPDATE OR DELETE ON core."AuditEvent"
  FOR EACH ROW
  EXECUTE FUNCTION core.reject_audit_event_change();

CREATE TRIGGER audit_event_no_truncate
  BEFORE TRUNCATE ON core."AuditEvent"
  FOR EACH STATEMENT
  EXECUTE FUNCTION core.reject_audit_event_change();
