import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ErrorNotice, Spinner, Table } from "@/components/ui";
import { formatDate, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { downloadCsv, Empty, fmtMoney, fmtNumber, fmtPct, num, R, ReportToolbar, Section, Stat, StatGrid, useBrandName, type ReportFiltersState } from "./shared";

const channelName = (c: string) => (c === "SMS" ? "SMS" : c === "WHATSAPP" ? "WhatsApp" : humanize(c));
const ofTarget = (actual: number, target: number | null) => (target ? `${fmtNumber(actual)} / ${fmtNumber(target)}` : fmtNumber(actual));

export default function MessagingReport({ filters }: { filters: ReportFiltersState }) {
  const trpc = useTRPC();
  const brandName = useBrandName();
  const q = useQuery({ ...trpc.reports.messaging.queryOptions(filters.input), enabled: !filters.error, placeholderData: keepPreviousData });
  const d = q.data;
  const m = d?.messages;
  const campaigns = d?.campaigns;

  const csv = d
    ? () => {
        const rows: (string | number | null)[][] = [];
        if (m) {
          rows.push(
            ["Channel", "Sent", "Delivered", "Delivery rate (%)", "Failed", "Waiting", "Received", "SMS parts billed", "Opt-outs (organization-wide)"],
            ...m.byChannel.map((c) => [channelName(c.channel), c.sent, c.delivered, c.deliveryRate, c.failed, c.pending, c.received, c.segments, c.optOuts]),
            [],
            ["Bulk send", "Reference", "Channel", "Status", "Created", "Recipients", "Sent", "Delivered", "Failed", "Skipped"],
            ...m.bulkSends.map((b) => [b.name, b.reference, channelName(b.channel), humanize(b.status), formatDate(b.createdAt), b.totalRecipients, b.sentCount, b.deliveredCount, b.failedCount, b.skippedCount]),
            [],
          );
        }
        if (campaigns) {
          rows.push(
            ["Campaign", "Reference", "Channel", "Status", "Starts", "Ends", "Messages sent", "Delivered", "Leads", "Lead target", "Conversions", "Conversion target", "Currency", "Budget", "Spend", "Cost per lead", "Won value", "ROI (%)"],
            ...campaigns.map((c) => [
              c.name, c.reference, c.medium ?? channelName(c.channel), humanize(c.status), formatDate(c.startsAt), formatDate(c.endsAt), c.sent, c.delivered, c.leads, c.targetLeads,
              c.conversions, c.targetConversions, c.currency, c.budget, c.spend, c.costPerLead, c.wonValue, c.roi,
            ]),
          );
        }
        downloadCsv("Messaging and campaigns", d.meta, filters.periodLabel, brandName, rows);
      }
    : undefined;

  return (
    <>
      <ReportToolbar title="Messaging & campaigns" meta={d?.meta} periodLabel={filters.periodLabel} onCsv={csv} />
      {q.isError && <ErrorNotice error={q.error} className="mb-5" />}
      {q.isPending && !filters.error && <Spinner />}
      {d && (
        <div className={q.isFetching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"}>
          {m && (
            <>
              <StatGrid>
                <Stat label="Messages sent" value={fmtNumber(m.totals.sent)} note={`${fmtNumber(m.totals.received)} replies and inbound messages`} />
                <Stat label="Delivery rate" value={fmtPct(m.totals.deliveryRate)} note={`${fmtNumber(m.totals.delivered)} confirmed delivered`} />
                <Stat label="Failed" value={fmtNumber(m.totals.failed)} note="Not accepted by the provider or the phone" />
                <Stat label="Opt-outs" value={fmtNumber(m.totals.optOuts)} note="Numbers that replied STOP (whole organization)" />
              </StatGrid>

              <Section title="By channel">
                {m.byChannel.length === 0 ? (
                  <Empty>No messages in this period.</Empty>
                ) : (
                  <Table head={["Channel", ...["Sent", "Delivered", "Delivery rate", "Failed", "Waiting", "Received", "SMS parts", "Opt-outs"].map(R)]} minWidth={860}>
                    {m.byChannel.map((c) => (
                      <tr key={c.channel}>
                        <td className="font-medium text-ink">{channelName(c.channel)}</td>
                        <td className={num}>{fmtNumber(c.sent)}</td>
                        <td className={num}>{fmtNumber(c.delivered)}</td>
                        <td className={num}>{fmtPct(c.deliveryRate)}</td>
                        <td className={num}>{fmtNumber(c.failed)}</td>
                        <td className={num}>{fmtNumber(c.pending)}</td>
                        <td className={num}>{fmtNumber(c.received)}</td>
                        <td className={num}>{c.channel === "SMS" ? fmtNumber(c.segments) : "—"}</td>
                        <td className={num}>{fmtNumber(c.optOuts)}</td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Section>

              <Section title="Bulk sends" subtitle="Bulk SMS and WhatsApp sends created in the period (latest 50).">
                {m.bulkSends.length === 0 ? (
                  <Empty>No bulk sends in this period.</Empty>
                ) : (
                  <Table head={["Bulk send", "Channel", "Status", "Created", ...["Recipients", "Sent", "Delivered", "Failed", "Skipped"].map(R)]} minWidth={940}>
                    {m.bulkSends.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <p className="font-medium text-ink">{b.name}</p>
                          <p className="text-[13px] text-ink-muted">{b.reference}</p>
                        </td>
                        <td>{channelName(b.channel)}</td>
                        <td>{humanize(b.status)}</td>
                        <td>{formatDate(b.createdAt)}</td>
                        <td className={num}>{fmtNumber(b.totalRecipients)}</td>
                        <td className={num}>{fmtNumber(b.sentCount)}</td>
                        <td className={num}>{fmtNumber(b.deliveredCount)}</td>
                        <td className={num}>{fmtNumber(b.failedCount)}</td>
                        <td className={num}>{fmtNumber(b.skippedCount)}</td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Section>
            </>
          )}

          {campaigns && (
            <Section title="Campaigns" subtitle="Campaigns running at any point in the period. Results are totals to date, not just this period.">
              {campaigns.length === 0 ? (
                <Empty>No approved campaigns ran in this period.</Empty>
              ) : (
                <Table head={["Campaign", "Status", ...["Sent", "Leads / target", "Conversions / target", "Spend", "Cost per lead", "Won value", "ROI"].map(R)]} minWidth={1000}>
                  {campaigns.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/campaigns/${c.id}`} className="font-medium text-link hover:text-navy print:text-ink">
                          {c.name}
                        </Link>
                        <p className="text-[13px] text-ink-muted">
                          {c.reference ?? "—"} · {c.medium ?? channelName(c.channel)}
                        </p>
                        <p className="whitespace-nowrap text-[13px] text-ink-muted">
                          {formatDate(c.startsAt)} – {c.endsAt ? formatDate(c.endsAt) : "open-ended"}
                        </p>
                      </td>
                      <td>{humanize(c.status)}</td>
                      <td className={num}>{fmtNumber(c.sent)}</td>
                      <td className={num}>{ofTarget(c.leads, c.targetLeads)}</td>
                      <td className={num}>{ofTarget(c.conversions, c.targetConversions)}</td>
                      <td className={num}>{fmtMoney(c.spend, c.currency)}</td>
                      <td className={num}>{fmtMoney(c.costPerLead, c.currency)}</td>
                      <td className={num}>{fmtMoney(c.wonValue, c.currency)}</td>
                      <td className={num}>{fmtPct(c.roi)}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Section>
          )}
        </div>
      )}
    </>
  );
}
