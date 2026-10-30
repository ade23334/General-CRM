// Placeholder data for the admin dashboard design. Replace with tRPC queries
// (e.g. dashboard.summary) once the underlying modules exist. Synthetic names only.

export const kpis = {
  convertedValue: { value: 128_450, change: 12.8 },
  openPipeline: { value: 486_200, openOpportunities: 32, change: 8.2 },
  newLeads: { value: 148, change: 18.4 },
  conversionRate: { value: 32.6, changePts: 4.2 },
};

export const pipelineStages = [
  { stage: "Qualified", value: 148_000, deals: 10 },
  { stage: "Discovery", value: 124_800, deals: 8 },
  { stage: "Proposal", value: 96_500, deals: 6 },
  { stage: "Negotiation", value: 68_400, deals: 5 },
  { stage: "Contract", value: 48_500, deals: 3 },
];

export const pipelineSummary = { weightedForecast: 188_300, coverage: 3.2 };

export const activityByDay = [
  { day: "Mon", calls: 24, emails: 9, meetings: 5 },
  { day: "Tue", calls: 30, emails: 18, meetings: 9 },
  { day: "Wed", calls: 20, emails: 15, meetings: 7 },
  { day: "Thu", calls: 36, emails: 24, meetings: 11 },
  { day: "Fri", calls: 29, emails: 18, meetings: 8 },
  { day: "Sat", calls: 19, emails: 12, meetings: 6 },
  { day: "Sun", calls: 17, emails: 13, meetings: 5 },
];
export const activityChange = 16.4;

export type Stage = (typeof pipelineStages)[number]["stage"];

export const recentOpportunities: {
  id: string;
  customer: string;
  product: string;
  stage: Stage;
  value: number;
  owner: string;
  closeDate: string;
}[] = [
  { id: "1", customer: "Chanda Agro Supplies", product: "Working capital facility", stage: "Negotiation", value: 24_500, owner: "Sarah Mwale", closeDate: "2026-10-30" },
  { id: "2", customer: "Lumbiya Hardware", product: "Asset finance", stage: "Proposal", value: 12_000, owner: "Alex Phiri", closeDate: "2026-10-31" },
  { id: "3", customer: "Kabwe Women's Co-op", product: "Group lending expansion", stage: "Contract", value: 48_500, owner: "James Banda", closeDate: "2026-11-02" },
  { id: "4", customer: "Tembo Transport", product: "Fleet expansion", stage: "Discovery", value: 32_800, owner: "Sarah Mwale", closeDate: "2026-11-06" },
  { id: "5", customer: "Nkhata Salons", product: "SME starter package", stage: "Qualified", value: 18_200, owner: "Emma Zulu", closeDate: "2026-11-10" },
];
export const opportunityTotals = { total: 32, pages: 7 };

export type TaskKind = "document" | "call" | "meeting";
export type TaskBucket = "today" | "week" | "overdue";

export const tasks: {
  id: string;
  title: string;
  kind: TaskKind;
  customer: string;
  owner: string;
  due: string;
  buckets: TaskBucket[];
}[] = [
  { id: "t1", title: "Send revised proposal", kind: "document", customer: "Chanda Agro Supplies", owner: "Sarah Mwale", due: "Overdue", buckets: ["today", "week", "overdue"] },
  { id: "t2", title: "Follow up with Olivia", kind: "call", customer: "Lumbiya Hardware", owner: "Alex Phiri", due: "10:30 AM", buckets: ["today", "week"] },
  { id: "t3", title: "Group lending demo", kind: "meeting", customer: "Kabwe Women's Co-op", owner: "James Banda", due: "02:00 PM", buckets: ["today", "week"] },
  { id: "t4", title: "Review contract terms", kind: "document", customer: "Nkhata Salons", owner: "Emma Zulu", due: "04:30 PM", buckets: ["today", "week"] },
  { id: "t5", title: "Branch visit: fleet inspection", kind: "meeting", customer: "Tembo Transport", owner: "Sarah Mwale", due: "Mon, Nov 2", buckets: ["week"] },
];
