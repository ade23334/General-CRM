import { router } from "./trpc.js";
import { systemRouter } from "../modules/system/system.router.js";

// Each CRM module adds its router here, e.g. leads: leadsRouter.
export const appRouter = router({
  system: systemRouter,
});

export type AppRouter = typeof appRouter;
