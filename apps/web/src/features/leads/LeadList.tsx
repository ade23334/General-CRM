import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, UserPlus } from "lucide-react";
import {
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  LEAD_STATUSES,
  LEAD_TEMPERATURES,
  type LeadJourneyPhase,
  type LeadStatus,
  type LeadTemperature,
} from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, PageHeader, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDate, formatMoney, humanize } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { leadStatusTone, temperatureTone } from "../customers/shared";

export default function LeadList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<LeadStatus | "">("");
  const [phase, setPhase] = useState<LeadJourneyPhase | "">("");
  const [temperature, setTemperature] = useState<LeadTemperature | "">("");
  const [ownerId, setOwnerId] = useState("");
  const [sourceId, setSourceId] = useState("");
  // /leads?campaignId=… lists the leads credited to one campaign (linked from the campaign page).
  const [params, setParams] = useSearchParams();
  const campaignId = params.get("campaignId") ?? "";
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search);

  const users = useQuery(trpc.users.options.queryOptions());
  const sources = useQuery(trpc.settings.leadSourceOptions.queryOptions());
  const leads = useQuery({
    ...trpc.leads.list.queryOptions({
      page,
      pageSize: 25,
      search: debouncedSearch || undefined,
      status: status || undefined,
      journeyPhase: phase || undefined,
      temperature: temperature || undefined,
      ownerId: ownerId || undefined,
      sourceId: sourceId || undefined,
      campaignId: campaignId || undefined,
    }),
    placeholderData: keepPreviousData,
  });

  const resetPage = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  const filtered = !!(debouncedSearch || status || phase || temperature || ownerId || sourceId || campaignId);
  const campaignName = campaignId ? leads.data?.items.find((l) => l.campaign?.id === campaignId)?.campaign?.name : undefined;

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        title="Leads"
        description="Prospects being qualified before they become customers."
        actions={
          can("leads.manage") && (
            <Link to="new">
              <Button>
                <Plus className="size-4" aria-hidden /> New lead
              </Button>
            </Link>
          )
        }
      />

      {campaignId && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#cfdcec] bg-brand-tint px-4 py-2.5 text-sm text-navy">
          Showing leads from campaign{" "}
          <Link to={`/campaigns/${campaignId}`} className="font-semibold underline">
            {campaignName ?? "this campaign"}
          </Link>
          <button
            onClick={() => {
              params.delete("campaignId");
              setParams(params, { replace: true });
              setPage(1);
            }}
            className="ml-auto text-xs font-medium text-link hover:underline"
          >
            Show all leads
          </button>
        </div>
      )}

      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <SearchInput value={search} onChange={resetPage(setSearch)} placeholder="Search name, phone, email, reference…" />
          <Select aria-label="Journey phase" value={phase} onChange={(e) => resetPage(setPhase)(e.target.value as LeadJourneyPhase | "")} className="w-auto">
            <option value="">Any phase</option>
            {LEAD_JOURNEY_PHASES.map((p, i) => (
              <option key={p} value={p}>
                {i + 1}. {LEAD_JOURNEY_PHASE_INFO[p].label}
              </option>
            ))}
          </Select>
          <Select aria-label="Status" value={status} onChange={(e) => resetPage(setStatus)(e.target.value as LeadStatus | "")} className="w-auto">
            <option value="">All statuses</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select aria-label="Temperature" value={temperature} onChange={(e) => resetPage(setTemperature)(e.target.value as LeadTemperature | "")} className="w-auto">
            <option value="">Any temperature</option>
            {LEAD_TEMPERATURES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
          <Select aria-label="Owner" value={ownerId} onChange={(e) => resetPage(setOwnerId)(e.target.value)} className="w-auto">
            <option value="">All owners</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Source" value={sourceId} onChange={(e) => resetPage(setSourceId)(e.target.value)} className="w-auto">
            <option value="">All sources</option>
            {sources.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>

        {leads.isPending ? (
          <Spinner />
        ) : leads.isError ? (
          <div className="p-5">
            <ErrorNotice error={leads.error} />
          </div>
        ) : leads.data.items.length === 0 ? (
          <EmptyState
            icon={<UserPlus className="size-7" />}
            title={filtered ? "No leads match these filters" : "No leads yet"}
            description={filtered ? "Try a different search or clear the filters." : "Capture a prospect to start tracking it through qualification."}
            action={
              !filtered &&
              can("leads.manage") && (
                <Link to="new">
                  <Button>
                    <Plus className="size-4" aria-hidden /> New lead
                  </Button>
                </Link>
              )
            }
          />
        ) : (
          <>
            <Table head={["Lead", "Phase", "Status", "Temperature", "Service", "Owner", "Follow-up", "Created"]} minWidth={1000}>
              {leads.data.items.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(l.id)}>
                  <td>
                    <Link to={l.id} onClick={(e) => e.stopPropagation()} className="font-medium text-link hover:underline">
                      {l.name}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {l.reference} · {l.phone}
                    </p>
                  </td>
                  <td className="whitespace-nowrap">
                    {l.status === "CONVERTED" || l.status === "LOST" || l.status === "DISQUALIFIED" ? (
                      <span className="text-ink-muted">—</span>
                    ) : (
                      <PhaseBadge phase={l.journeyPhase} />
                    )}
                  </td>
                  <td>
                    <Badge tone={leadStatusTone[l.status]}>{humanize(l.status)}</Badge>
                  </td>
                  <td>
                    <Badge tone={temperatureTone[l.temperature]}>{humanize(l.temperature)}</Badge>
                  </td>
                  <td className="text-ink-muted">
                    {l.service?.name ?? "—"}
                    {l.estimatedAmount && <p className="text-xs tabular-nums">{formatMoney(l.estimatedAmount, l.currency ?? "ZMW")}</p>}
                    {l.campaign && <p className="truncate text-xs text-link">Campaign: {l.campaign.name}</p>}
                  </td>
                  <td className="text-ink-muted">{l.owner?.name ?? "Unassigned"}</td>
                  <td className="text-ink-muted">{formatDate(l.nextFollowUpAt)}</td>
                  <td className="text-ink-muted">{formatDate(l.createdAt)}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={leads.data.page} pageSize={leads.data.pageSize} total={leads.data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </div>
  );
}

/** "3/5 Needs assessment" with a small progress bar. */
function PhaseBadge({ phase }: { phase: LeadJourneyPhase }) {
  const step = LEAD_JOURNEY_PHASES.indexOf(phase) + 1;
  return (
    <div>
      <p className="text-sm text-ink">{LEAD_JOURNEY_PHASE_INFO[phase].label}</p>
      <div className="mt-1 flex items-center gap-1.5" aria-label={`Phase ${step} of 5`}>
        {LEAD_JOURNEY_PHASES.map((p, i) => (
          <span key={p} className={`h-1 w-4 rounded-full ${i < step ? "bg-navy" : "bg-line"}`} />
        ))}
      </div>
    </div>
  );
}
