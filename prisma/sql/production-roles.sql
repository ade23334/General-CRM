-- Production database roles (README §8.8: separate migration and runtime credentials).
--
-- NOT a Prisma migration: role names and passwords are per environment, and creating roles needs an
-- administrator. Run it once per environment (staging, production) as the database administrator, e.g.
--   psql "$ADMIN_DATABASE_URL" -v migrator_password=... -v app_password=... -f prisma/sql/production-roles.sql
-- (use long random passwords and keep them in the secrets manager, never in the repo).
-- On Neon, roles made in the console are given neon_superuser, which crm_app must NOT have: create
-- crm_app with this script (CREATE ROLE works for the project owner) rather than in the console.
--
-- Result:
--   crm_migrator  owns the schemas and tables; used ONLY by `prisma migrate deploy` (and the seed / admin
--                 scripts) at release time. Never given to the running app.
--   crm_app       the running API. Can read and write rows, nothing else: no CREATE/ALTER/DROP, can't
--                 disable triggers (only owners can), and on core."AuditEvent" may only SELECT and INSERT.
--
-- Afterwards, in each environment's secrets:
--   DIRECT_URL   = crm_migrator's URL   (schema.prisma `directUrl`: what `prisma migrate deploy` uses)
--   DATABASE_URL = crm_app's URL        (what the running API uses)
-- The seed and create-admin scripts write rows only, so they can run with either.

-- 1. Roles ------------------------------------------------------------------------------------------
CREATE ROLE crm_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE crm_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

-- 2. Ownership: everything belongs to the migrator ---------------------------------------------------
-- (Run on an existing database where another role created the objects; harmless on an empty one.)
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT nspname FROM pg_namespace WHERE nspname IN ('core', 'crm') LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO crm_migrator', r.nspname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('core', 'crm') AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
  LOOP
    EXECUTE format('ALTER %s %I.%I OWNER TO crm_migrator',
      CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
      r.nspname, r.relname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname IN ('core', 'crm') AND t.typtype = 'e'
  LOOP
    EXECUTE format('ALTER TYPE %I.%I OWNER TO crm_migrator', r.nspname, r.typname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('core', 'crm')
  LOOP
    EXECUTE format('ALTER FUNCTION %I.%I(%s) OWNER TO crm_migrator', r.nspname, r.proname, r.args);
  END LOOP;
END $$;
-- Prisma's migration history table lives in "public".
ALTER TABLE IF EXISTS public."_prisma_migrations" OWNER TO crm_migrator;
GRANT CREATE ON SCHEMA public TO crm_migrator;

-- 3. Runtime grants ----------------------------------------------------------------------------------
REVOKE ALL ON SCHEMA public FROM crm_app;
REVOKE CREATE ON SCHEMA core, crm FROM crm_app;
GRANT USAGE ON SCHEMA core, crm TO crm_app;
-- (Enum types are usable by everyone by default, so no type grant is needed.)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core, crm TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA core, crm TO crm_app;

-- The audit log: add and read only (the append-only triggers stay as a second line of defence).
REVOKE UPDATE, DELETE, TRUNCATE ON core."AuditEvent" FROM crm_app;

-- 4. Future objects created by migrations get the same grants automatically ------------------------
ALTER DEFAULT PRIVILEGES FOR ROLE crm_migrator IN SCHEMA core, crm
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO crm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_migrator IN SCHEMA core, crm
  GRANT USAGE, SELECT ON SEQUENCES TO crm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_migrator IN SCHEMA core, crm
  GRANT USAGE ON TYPES TO crm_app;

-- 5. Check (run as crm_app; each should fail with "permission denied" or the append-only error) ------
--   UPDATE core."AuditEvent" SET action = action WHERE false;
--   ALTER TABLE core."AuditEvent" DISABLE TRIGGER audit_event_no_update_delete;
--   CREATE TABLE crm.should_fail (id int);
