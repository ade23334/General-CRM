import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BellRing, Megaphone, Plus } from "lucide-react";
import { CAMPAIGN_CHANNELS, CAMPAIGN_CHANNEL_LABELS, CAMPAIGN_OBJECTIVES, CAMPAIGN_OBJECTIVE_INFO, type CampaignStatusValue } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, PageHeader, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { CampaignStatusBadge, channelLabel, dateRange, nf, ObjectiveBadge, RoiValue, TargetProgress } from "./shared";

type Tab = "" | "DRAFT" | "PENDING_APPROVAL" | "ACTIVE" | "COMPLETED" | "CANCELLED";
const TABS: { value: Tab; label: string }[] = [
  { value: "", label: "All" },
  { value: "DRAFT", label: "Draft" },
  { value: "PENDING_APPROVAL", label: "Awaiting approval" },
  { value: "ACTIVE", label: "Active" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

export default function CampaignList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("");
  const [objective, setObjective] = useState("");
  const [channel, setChannel] = useState("");
  const [search, setSearch] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const term = useDebounced(search.trim());

  const list = useQuery({
    ...trpc.campaigns.list.queryOptions({
      page: pageNo,
      pageSize: 20,
      status: (tab || undefined) as CampaignStatusValue | "ACTIVE" | undefined,
      objective: (objective || undefined) as (typeof CAMPAIGN_OBJECTIVES)[number] | undefined,
      channel: (channel || undefined) as (typeof CAMPAIGN_CHANNELS)[number] | undefined,
      search: term || undefined,
    }),
    placeholderData: keepPreviousData,
  });

  const reset = () => setPageNo(1);

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Campaigns"
        description="Plan, approve and measure marketing campaigns: who they reach, the leads they bring and what they're worth."
        actions={
          can("campaigns.manage") && (
            <Button onClick={() => navigate("/campaigns/new")}>
              <Plus className="size-4" aria-hidden /> New campaign
            </Button>
          )
        }
      />

      {list.data && list.data.awaitingMyApproval.length > 0 && (
        <div className="mb-6 flex flex-wrap items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <BellRing className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-ink">Awaiting your approval</p>
            <ul className="mt-1 space-y-0.5">
              {list.data.awaitingMyApproval.map((c) => (
                <li key={c.id}>
                  <Link to={`/campaigns/${c.id}`} className="text-link hover:underline">
                    {c.name}
                  </Link>{" "}
                  <span className="text-ink-muted">· {c.reference}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <nav className="mb-4 flex gap-6 overflow-x-auto border-b border-line text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Campaign status">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => {
              setTab(t.value);
              reset();
            }}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 pb-3 pt-1 transition-colors",
              tab === t.value ? "border-navy font-semibold text-navy" : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <Panel>
        <div className="flex flex-wrap gap-3 border-b border-line px-5 py-4">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              reset();
            }}
            placeholder="Search name or reference…"
          />
          <Select
            aria-label="Objective"
            value={objective}
            onChange={(e) => {
              setObjective(e.target.value);
              reset();
            }}
            className="w-auto"
          >
            <option value="">Any objective</option>
            {CAMPAIGN_OBJECTIVES.map((o) => (
              <option key={o} value={o}>
                {CAMPAIGN_OBJECTIVE_INFO[o].label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Channel"
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
              reset();
            }}
            className="w-auto"
          >
            <option value="">Any channel</option>
            {CAMPAIGN_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {CAMPAIGN_CHANNEL_LABELS[c]}
              </option>
            ))}
          </Select>
        </div>

        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorNotice error={list.error} className="m-5" />
        ) : list.data.items.length === 0 ? (
          <EmptyState
            icon={<Megaphone className="size-8" />}
            title={tab || objective || channel || term ? "No campaigns match" : "No campaigns yet"}
            description="Campaigns group the messages you send and the leads they bring in, so you can see what worked."
            action={
              can("campaigns.manage") && !tab && !term ? (
                <Button onClick={() => navigate("/campaigns/new")}>
                  <Plus className="size-4" aria-hidden /> New campaign
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table head={["Campaign", "Status", "Dates", "Budget / spend", "Reach", "Leads", "Conversions", "Won value", "ROI"]} minWidth={1100}>
              {list.data.items.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(`/campaigns/${c.id}`)}>
                  <td>
                    <Link to={`/campaigns/${c.id}`} className="font-medium text-link hover:underline" onClick={(e) => e.stopPropagation()}>
                      {c.name}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                      <span className="font-mono">{c.reference}</span>
                      <ObjectiveBadge objective={c.objective} />
                      <span>{channelLabel(c.channel, c.medium)}</span>
                    </div>
                  </td>
                  <td>
                    <CampaignStatusBadge status={c.status} />
                  </td>
                  <td className="whitespace-nowrap text-ink-muted">{dateRange(c.startsAt, c.endsAt)}</td>
                  <td className="whitespace-nowrap tabular-nums">
                    <span className="text-ink">{c.budget ? formatMoney(c.budget, c.currency ?? "ZMW") : "—"}</span>
                    <span className="block text-xs text-ink-muted">{c.actualSpend ? `${formatMoney(c.actualSpend, c.currency ?? "ZMW")} spent` : "Spend not recorded"}</span>
                  </td>
                  <td className="tabular-nums">
                    {c.channel === "OTHER" ? (
                      <span className="text-ink-muted">Offline</span>
                    ) : (
                      <>
                        {nf.format(c.metrics.delivered)}
                        <span className="block text-xs text-ink-muted">of {nf.format(c.metrics.sent)} sent</span>
                      </>
                    )}
                  </td>
                  <td>
                    <TargetProgress value={c.metrics.leads} target={c.targetLeads} />
                  </td>
                  <td>
                    <TargetProgress value={c.metrics.conversions} target={c.targetConversions} />
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-ink">{formatMoney(c.metrics.wonValue ?? 0, c.currency ?? "ZMW")}</td>
                  <td>
                    <RoiValue roi={c.metrics.roi} />
                  </td>
                </tr>
              ))}
            </Table>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPageNo} />
          </>
        )}
      </Panel>
    </div>
  );
}
