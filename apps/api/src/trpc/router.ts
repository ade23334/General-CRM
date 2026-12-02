import { router } from "./trpc.js";
import { auditRouter } from "../modules/audit/audit.router.js";
import { authRouter } from "../modules/auth/auth.router.js";
import { branchesRouter } from "../modules/branches/branches.router.js";
import { dashboardRouter } from "../modules/dashboard/dashboard.router.js";
import { campaignsRouter } from "../modules/campaigns/campaigns.router.js";
import { customersRouter } from "../modules/customers/customers.router.js";
import { documentsRouter } from "../modules/documents/documents.router.js";
import { leadsRouter } from "../modules/leads/leads.router.js";
import { lmsRouter } from "../modules/lms-integration/lms.router.js";
import { omnichannelRouter } from "../modules/omnichannel/omnichannel.router.js";
import { notificationsRouter } from "../modules/notifications/notifications.router.js";
import { profileRouter } from "../modules/profile/profile.router.js";
import { opportunitiesRouter } from "../modules/opportunities/opportunities.router.js";
import { reportsRouter } from "../modules/reports/reports.router.js";
import { supportRouter } from "../modules/support/support.router.js";
import { settingsRouter } from "../modules/settings/settings.router.js";
import { tasksRouter } from "../modules/tasks/tasks.router.js";
import { systemRouter } from "../modules/system/system.router.js";
import { usersRouter } from "../modules/users/users.router.js";
import { workflowsRouter } from "../modules/workflows/workflows.router.js";

// Each CRM module adds its router here, e.g. leads: leadsRouter.
export const appRouter = router({
  audit: auditRouter,
  auth: authRouter,
  branches: branchesRouter,
  campaigns: campaignsRouter,
  customers: customersRouter,
  dashboard: dashboardRouter,
  documents: documentsRouter,
  leads: leadsRouter,
  lms: lmsRouter,
  omnichannel: omnichannelRouter,
  notifications: notificationsRouter,
  opportunities: opportunitiesRouter,
  profile: profileRouter,
  reports: reportsRouter,
  settings: settingsRouter,
  support: supportRouter,
  system: systemRouter,
  tasks: tasksRouter,
  users: usersRouter,
  workflows: workflowsRouter,
});

export type AppRouter = typeof appRouter;
