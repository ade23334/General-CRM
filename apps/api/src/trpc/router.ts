import { router } from "./trpc.js";
import { authRouter } from "../modules/auth/auth.router.js";
import { systemRouter } from "../modules/system/system.router.js";

// Each CRM module adds its router here, e.g. leads: leadsRouter.
export const appRouter = router({
  auth: authRouter,
  system: systemRouter,
});

export type AppRouter = typeof appRouter;
