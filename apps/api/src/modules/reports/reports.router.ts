import { reportInputSchema } from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import {
  customersActivityReport,
  leadsReport,
  messagingReport,
  pipelineReport,
  portfolioReport,
  staffReport,
  summaryReport,
  supportReport,
} from "./reports.service.js";

// Every report needs reports.read; each one also checks permission for the data it shows.
const report = permissionProcedure("reports.read").input(reportInputSchema);

export const reportsRouter = router({
  summary: report.query(({ ctx, input }) => summaryReport({ prisma: ctx.prisma, user: ctx.user, input })),
  leads: report.query(({ ctx, input }) => leadsReport({ prisma: ctx.prisma, user: ctx.user, input })),
  pipeline: report.query(({ ctx, input }) => pipelineReport({ prisma: ctx.prisma, user: ctx.user, input })),
  portfolio: report.query(({ ctx, input }) => portfolioReport({ prisma: ctx.prisma, user: ctx.user, input })),
  customers: report.query(({ ctx, input }) => customersActivityReport({ prisma: ctx.prisma, user: ctx.user, input })),
  staff: report.query(({ ctx, input }) => staffReport({ prisma: ctx.prisma, user: ctx.user, input })),
  support: report.query(({ ctx, input }) => supportReport({ prisma: ctx.prisma, user: ctx.user, input })),
  messaging: report.query(({ ctx, input }) => messagingReport({ prisma: ctx.prisma, user: ctx.user, input })),
});
