-- Last time the person actually used the app (not background refreshes). Drives the idle sign-out.
ALTER TABLE "core"."UserSession" ADD COLUMN     "lastActiveAt" TIMESTAMPTZ(6);