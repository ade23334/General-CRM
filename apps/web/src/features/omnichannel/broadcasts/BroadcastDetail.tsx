import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Check, X } from "lucide-react";
import { Badge, Button, DetailList, EmptyState, ErrorNotice, Field, Modal, Pagination, Panel, PanelHeader, Select, Spinner, Table, Textarea, type BadgeTone } from "@/components/ui";
import { formatDateTime, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ConfirmModal, formError, FormErrorNotice } from "@/features/settings/shared";
import { BroadcastStatusBadge, nf, type BroadcastDetailData } from "./shared";

const SEGMENTS = [
  { key: "delivered", label: "Delivered", className: "bg-positive" },
  { key: "sent", label: "Sent (awaiting report)", className: "bg-chart-3" },
  { key: "queued", label: "Queued", className: "bg-chart-5" },
  { key: "failed", label: "Failed", className: "bg-danger" },
  { key: "cancelled", label: "Not sent (opted out or cancelled)", className: "bg-ink-muted/40" },
] as const;

const messageTone: Record<string, BadgeTone> = { QUEUED: "neutral", SENT: "blue", DELIVERED: "green", READ: "green", FAILED: "red", CANCELLED: "neutral" };

function Progress({ b }: { b: BroadcastDetailData }) {
  const total = Object.values(b.counts).reduce((n, v) => n + v, 0);
  if (b.expanding) {
    return <p className="px-5 py-6 text-sm text-ink-muted">Preparing the recipient list… messages start sending in a moment.</p>;
  }
  if (total === 0) {
    return <p className="px-5 py-6 text-sm text-ink-muted">Nothing has been sent yet.</p>;
  }
  return (
    <div className="space-y-4 px-5 py-5">
      <div className="flex h-3 overflow-hidden rounded-full bg-chart-track" role="img" aria-label="Delivery progress">
        {SEGMENTS.map((s) => {
          const v = b.counts[s.key];
          return v > 0 ? <div key={s.key} className={cn("h-full", s.className)} style={{ width: `${(v / total) * 100}%` }} title={`${s.label}: ${v}`} /> : null;
        })}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-5">
        {SEGMENTS.map((s) => (
          <div key={s.key}>
            <dt className="flex items-center gap-1.5 text-ink-muted">
              <span className={cn("size-2.5 rounded-sm", s.className)} aria-hidden /> {s.label}
            </dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{nf.format(b.counts[s.key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function audienceText(b: BroadcastDetailData) {
  const a = b.audience;
  const parts: string[] = [a.source === "CUSTOMERS" ? "Customers" : "Open leads"];
  if (a.branchIds?.length) parts.push(`${a.branchIds.length} branch${a.branchIds.length === 1 ? "" : "es"}`);
  if (a.customerStatuses?.length) parts.push(`status ${a.customerStatuses.map(humanize).join(", ")}`);
  if (a.customerTypes?.length) parts.push(a.customerTypes.map(humanize).join(" & "));
  if (a.tagIds?.length) parts.push(`${a.tagIds.length} tag${a.tagIds.length === 1 ? "" : "s"}`);
  if (a.hasOverdueLoan) parts.push("with an overdue loan");
  if (a.leadStatuses?.length) parts.push(`status ${a.leadStatuses.map(humanize).join(", ")}`);
  if (a.serviceIds?.length) parts.push(`${a.serviceIds.length} service${a.serviceIds.length === 1 ? "" : "s"}`);
  if (a.extraNumbers?.length) parts.push(`+ ${a.extraNumbers.length} extra number${a.extraNumbers.length === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

export default function BroadcastDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [recipientsPage, setRecipientsPage] = useState(1);
  const [recipientsStatus, setRecipientsStatus] = useState("");
  const [modal, setModal] = useState<null | "approve" | "reject" | "cancel">(null);
  const [reason, setReason] = useState("");

  const q = useQuery({
    ...trpc.omnichannel.broadcasts.get.queryOptions({ id, recipientsPage, recipientsPageSize: 25, recipientsStatus: (recipientsStatus || undefined) as never }),
    refetchInterval: (query) => (query.state.data && ["SENDING", "SCHEDULED"].includes(query.state.data.status) ? 5000 : false),
  });
  const invalidate = () => queryClient.invalidateQueries(trpc.omnichannel.broadcasts.pathFilter());
  const done = async () => {
    await invalidate();
    setModal(null);
    setReason("");
  };
  const approve = useMutation(trpc.omnichannel.broadcasts.approve.mutationOptions({ onSuccess: done }));
  const reject = useMutation(trpc.omnichannel.broadcasts.reject.mutationOptions({ onSuccess: done }));
  const cancel = useMutation(trpc.omnichannel.broadcasts.cancel.mutationOptions({ onSuccess: done }));

  const back = (
    <Link to=".." relative="path" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Bulk SMS
    </Link>
  );
  if (q.isPending) return <Spinner />;
  if (q.isError) {
    return (
      <div>
        {back}
        <ErrorNotice error={q.error} className="mt-4" />
      </div>
    );
  }
  const b = q.data;

  return (
    <div>
      {back}
      <div className="mb-5 mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-semibold text-ink">{b.name}</h2>
            <BroadcastStatusBadge status={b.status} />
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            <span className="font-mono">{b.reference}</span> · created by {b.createdBy.name} on {formatDateTime(b.createdAt)}
            {b.campaign && (
              <>
                {" · "}
                <Link to={`/campaigns/${b.campaign.id}`} className="text-link hover:underline">
                  Campaign: {b.campaign.name}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {b.canApprove && (
            <>
              <Button variant="secondary" onClick={() => setModal("reject")}>
                <X className="size-4" aria-hidden /> Reject
              </Button>
              <Button onClick={() => setModal("approve")}>
                <Check className="size-4" aria-hidden /> Approve
              </Button>
            </>
          )}
          {b.canCancel && (
            <Button variant="secondary" onClick={() => setModal("cancel")}>
              <Ban className="size-4" aria-hidden /> Cancel send
            </Button>
          )}
        </div>
      </div>

      {b.status === "PENDING_APPROVAL" && (
        <p className="mb-5 rounded-xl bg-[#fdf1e1] px-4 py-3 text-sm text-[#8a5a0b]">
          Waiting for approval: it goes to more than {nf.format(b.threshold)} people, so someone other than {b.createdBy.name} must approve it.
        </p>
      )}
      {b.rejectedReason && (
        <p className="mb-5 rounded-xl bg-red-50 px-4 py-3 text-sm text-danger">
          {b.status === "FAILED" ? b.rejectedReason : `Rejected by ${b.approvedBy?.name ?? "an approver"}: ${b.rejectedReason}`}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader title="Delivery" description={b.status === "SENDING" ? "Updates every few seconds." : undefined} />
            <Progress b={b} />
          </Panel>

          <Panel>
            <PanelHeader
              title="Recipients"
              actions={
                <Select
                  aria-label="Recipient status"
                  value={recipientsStatus}
                  onChange={(e) => {
                    setRecipientsStatus(e.target.value);
                    setRecipientsPage(1);
                  }}
                  className="h-9 w-auto"
                >
                  <option value="">All</option>
                  {["QUEUED", "SENT", "DELIVERED", "FAILED", "CANCELLED"].map((s) => (
                    <option key={s} value={s}>
                      {humanize(s)}
                    </option>
                  ))}
                </Select>
              }
            />
            {b.recipients.items.length === 0 ? (
              <EmptyState title={b.status === "PENDING_APPROVAL" || b.status === "SCHEDULED" ? "Recipients are listed once sending starts" : "No recipients with this status"} />
            ) : (
              <>
                <Table head={["Recipient", "Number", "Status", "Updated"]} minWidth={640}>
                  {b.recipients.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.link ? (
                          <Link to={`/${r.link.kind === "customer" ? "customers" : "leads"}/${r.link.id}`} className="text-link hover:underline">
                            {r.name || "Unnamed"}
                          </Link>
                        ) : (
                          <span className="text-ink-muted">{r.name || "Extra number"}</span>
                        )}
                      </td>
                      <td className="font-mono text-sm">{r.address}</td>
                      <td>
                        <Badge tone={messageTone[r.status] ?? "neutral"}>{humanize(r.status)}</Badge>
                        {r.errorMessage && <p className="mt-1 text-xs text-ink-muted">{r.errorMessage}</p>}
                      </td>
                      <td className="text-sm text-ink-muted">{formatDateTime(r.deliveredAt ?? r.sentAt)}</td>
                    </tr>
                  ))}
                </Table>
                <Pagination page={b.recipients.page} pageSize={b.recipients.pageSize} total={b.recipients.total} onPage={setRecipientsPage} />
              </>
            )}
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel>
            <PanelHeader title="Message" />
            <div className="px-5 py-4">
              <p className="whitespace-pre-wrap rounded-xl bg-surface px-4 py-3 text-sm text-ink">{b.body}</p>
              {b.template && <p className="mt-2 text-xs text-ink-muted">From template “{b.template.name}”</p>}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Details" />
            <div className="px-5 py-4">
              <DetailList
                items={[
                  { label: "Audience", value: audienceText(b) },
                  { label: "Recipients", value: nf.format(b.totalRecipients) },
                  { label: "Left out", value: `${nf.format(b.skippedCount)} (opted out, invalid or duplicate)` },
                  { label: "Estimated SMS parts", value: nf.format(b.estimatedSegments) },
                  { label: "Scheduled", value: b.scheduledAt ? formatDateTime(b.scheduledAt) : b.status === "PENDING_APPROVAL" ? "After approval" : "Immediately" },
                  {
                    label: "Approved",
                    value:
                      b.approvedAt && !b.rejectedReason
                        ? `${formatDateTime(b.approvedAt)} by ${b.approvedBy?.name}`
                        : b.campaign && !b.approvalRequired
                          ? "Through the campaign"
                          : b.approvalRequired
                            ? "Required"
                            : "Not required",
                  },
                  { label: "Started", value: b.startedAt ? formatDateTime(b.startedAt) : null },
                  { label: "Finished", value: b.completedAt ? formatDateTime(b.completedAt) : b.cancelledAt ? `Cancelled ${formatDateTime(b.cancelledAt)}` : null },
                ]}
              />
            </div>
          </Panel>
          {b.failureReasons.length > 0 && (
            <Panel>
              <PanelHeader title="Why some weren't sent" />
              <ul className="divide-y divide-line">
                {b.failureReasons.map((r) => (
                  <li key={r.reason} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
                    <span className="text-ink">{r.reason}</span>
                    <span className="tabular-nums text-ink-muted">{nf.format(r.count)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </aside>
      </div>

      <ConfirmModal
        open={modal === "approve"}
        title="Approve this bulk send?"
        description={`${nf.format(b.totalRecipients)} people will receive this SMS${b.scheduledAt ? ` from ${formatDateTime(b.scheduledAt)}` : " within a few seconds"}.`}
        confirmLabel="Approve and send"
        loading={approve.isPending}
        error={formError(approve.error).message}
        onConfirm={() => approve.mutate({ id: b.id })}
        onClose={() => setModal(null)}
      />
      <ConfirmModal
        open={modal === "cancel"}
        title="Cancel this bulk send?"
        description={b.status === "SENDING" ? "Messages not yet sent will be stopped. Messages already sent can't be recalled." : "Nothing will be sent."}
        confirmLabel="Cancel send"
        danger
        loading={cancel.isPending}
        error={formError(cancel.error).message}
        onConfirm={() => cancel.mutate({ id: b.id })}
        onClose={() => setModal(null)}
      />
      <Modal
        open={modal === "reject"}
        onClose={() => setModal(null)}
        title="Reject this bulk send?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>
              Back
            </Button>
            <Button variant="danger" loading={reject.isPending} disabled={reason.trim().length < 3} onClick={() => reject.mutate({ id: b.id, reason: reason.trim() })}>
              Reject
            </Button>
          </>
        }
      >
        <Field label="Reason" htmlFor="reject-reason" required hint={`${b.createdBy.name} will see this.`}>
          <Textarea id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormErrorNotice message={formError(reject.error).message} />
      </Modal>
    </div>
  );
}
