import type { PrismaClient } from "@prisma/client";
import { DEFAULT_JOURNEY_CHECKLISTS, journeyChecklistsSchema, type JourneyChecklists } from "@mfcrm/contracts";

export const PIPELINE_STAGES_KEY = "pipeline.stages";
export const DEFAULT_PIPELINE_STAGES = ["Qualified", "Discovery", "Proposal", "Negotiation", "Contract"];

/** Ordered opportunity pipeline stages for an organization, falling back to the defaults. */
export async function getPipelineStages(prisma: PrismaClient, organizationId: string): Promise<string[]> {
  const setting = await prisma.systemSetting.findUnique({
    where: { organizationId_key: { organizationId, key: PIPELINE_STAGES_KEY } },
  });
  const value = setting?.value;
  return Array.isArray(value) && value.every((v) => typeof v === "string") && value.length > 0
    ? (value as string[])
    : DEFAULT_PIPELINE_STAGES;
}

export const JOURNEY_CHECKLISTS_KEY = "lead.journey.checklists";

/** Per-phase lead journey checklists, falling back to the defaults for any phase not configured. */
export async function getJourneyChecklists(prisma: PrismaClient, organizationId: string): Promise<JourneyChecklists> {
  const setting = await prisma.systemSetting.findUnique({
    where: { organizationId_key: { organizationId, key: JOURNEY_CHECKLISTS_KEY } },
  });
  const parsed = journeyChecklistsSchema.safeParse(setting?.value);
  return parsed.success ? parsed.data : DEFAULT_JOURNEY_CHECKLISTS;
}

/** Ids of checklist items that were removed. Kept so a new item never reuses an id that leads' progress refers to. */
export const RETIRED_CHECKLIST_IDS_KEY = "lead.journey.retired_checklist_ids";

export async function getRetiredChecklistIds(prisma: Pick<PrismaClient, "systemSetting">, organizationId: string): Promise<string[]> {
  const setting = await prisma.systemSetting.findUnique({
    where: { organizationId_key: { organizationId, key: RETIRED_CHECKLIST_IDS_KEY } },
  });
  const value = setting?.value;
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
