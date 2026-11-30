import { z } from "zod";

/** The reports available in the Reports module, in tab order. */
export const REPORT_KINDS = ["summary", "leads", "pipeline", "staff", "messaging"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** Longest period one report may cover, so a single request can't scan the whole database many times over. */
export const REPORT_MAX_DAYS = 731;

/** Every report takes a period (`to` exclusive) and an optional branch. */
export const reportInputSchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    branchId: z.string().uuid().optional(),
  })
  .refine((v) => v.to > v.from, { message: "The end date must be after the start date", path: ["to"] })
  .refine((v) => v.to.getTime() - v.from.getTime() <= REPORT_MAX_DAYS * 86_400_000, {
    message: "Choose a period of two years or less",
    path: ["from"],
  });
export type ReportInput = z.infer<typeof reportInputSchema>;
