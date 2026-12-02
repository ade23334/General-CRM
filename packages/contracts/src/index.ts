import { z } from "zod";

export * from "./common.js";
export * from "./permissions.js";
export * from "./branches.js";
export * from "./users.js";
export * from "./settings.js";
export * from "./leads.js";
export * from "./customers.js";
export * from "./opportunities.js";
export * from "./audit.js";
export * from "./lms.js";
export * from "./journey.js";
export * from "./services.js";
export * from "./tasks.js";
export * from "./activities.js";
export * from "./omnichannel.js";
export * from "./auth.js";
export * from "./campaigns.js";
export * from "./broadcasts.js";
export * from "./reports.js";
export * from "./support.js";
export * from "./documents.js";
export * from "./notifications.js";
export * from "./workflows.js";
export * from "./profile.js";

export const loginInputSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  rememberMe: z.boolean().default(false),
});
export type LoginInput = z.infer<typeof loginInputSchema>;
