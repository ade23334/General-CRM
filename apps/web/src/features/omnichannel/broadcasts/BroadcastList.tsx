import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareText, Plus, ShieldCheck } from "lucide-react";
import { Button, EmptyState, ErrorNotice, Field, Input, Modal, Pagination, Panel, Select, Spinner, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { formError, FormErrorNotice } from "@/features/settings/shared";
import { BULK_STATUS_FILTERS, BroadcastStatusBadge, MiniProgress, nf, type BroadcastItem } from "./shared";

function ThresholdModal({ current, onClose }: { current: number; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(current));
  const save = useMutation(
    trpc.omnichannel.broadcasts.setThreshold.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.omnichannel.broadcasts.pathFilter());
        onClose();
      },
    }),
  );
  const err = formError(save.error);
  return (
    <Modal
      open
      onClose={onClose}
      title="Approval threshold"
      description="Bulk sends to more recipients than this need approval from someone other than the creator."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate({ threshold: Number(value) })}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Recipients" htmlFor="threshold" error={err.fields.threshold}>
        <Input id="threshold" type="number" min={1} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <FormErrorNotice message={err.fields.threshold ? undefined : err.message} />
    </Modal>
  );
}

function ApprovalCallout({ items }: { items: BroadcastItem[] }) {
  if (items.length === 0) return null;
  return (
    <Panel className="mb-6 border-amber-300 bg-[#fffaf0]">
      <div className="flex items-start gap-3 px-5 py-4">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-[#8a5a0b]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">
            {items.length} bulk send{items.length === 1 ? "" : "s"} need{items.length === 1 ? "s" : ""} your approval
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {items.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-2">
                <Link to={b.id} className="font-medium text-link hover:underline">
                  {b.name}
                </Link>
                <span className="text-ink-muted">
                  {nf.format(b.totalRecipients)} recipients · by {b.createdBy.name} · {formatDateTime(b.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}

export default function BroadcastList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [editThreshold, setEditThreshold] = useState(false);
  const list = useQuery({
    ...trpc.omnichannel.broadcasts.list.queryOptions({ status: (status || undefined) as never, page, pageSize: 20 }),
    refetchInterval: (q) => (q.state.data?.items.some((b) => b.status === "SENDING") ? 5000 : false),
  });
  const threshold = useQuery(trpc.omnichannel.broadcasts.threshold.queryOptions());

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Bulk SMS</h2>
          <p className="text-sm text-ink-muted">
            Send one message to many customers or leads. Opted-out numbers are always left out.
            {threshold.data && (
              <>
                {" "}
                Sends to more than <span className="font-medium text-ink">{nf.format(threshold.data.threshold)}</span> people need a second person's approval.
                {can("communications.manage") && (
                  <button onClick={() => setEditThreshold(true)} className="ml-1 font-medium text-link hover:underline">
                    Change
                  </button>
                )}
              </>
            )}
          </p>
        </div>
        {can("communications.bulk") && (
          <Button onClick={() => navigate("new")}>
            <Plus className="size-4" aria-hidden /> New bulk SMS
          </Button>
        )}
      </div>

      {list.data && <ApprovalCallout items={list.data.pendingForMe} />}

      <Panel>
        <div className="flex flex-wrap gap-3 border-b border-line px-5 py-3">
          <Select
            aria-label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-auto min-w-48"
          >
            {BULK_STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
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
            icon={<MessageSquareText className="size-8" />}
            title={status ? "No bulk sends with this status" : "No bulk sends yet"}
            description="Bulk SMS lets you reach a whole segment, such as customers with overdue loans, in one go."
            action={
              can("communications.bulk") && !status ? (
                <Button onClick={() => navigate("new")}>
                  <Plus className="size-4" aria-hidden /> New bulk SMS
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table head={["Send", "Status", "Recipients", "Sent / delivered / failed", "When", "Created by"]} minWidth={860}>
              {list.data.items.map((b) => (
                <tr key={b.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(b.id)}>
                  <td>
                    <Link to={b.id} className="font-medium text-link hover:underline" onClick={(e) => e.stopPropagation()}>
                      {b.name}
                    </Link>
                    <p className="font-mono text-xs text-ink-muted">{b.reference}</p>
                    {b.campaign && (
                      <Link to={`/campaigns/${b.campaign.id}`} onClick={(e) => e.stopPropagation()} className="text-xs text-link hover:underline">
                        Campaign: {b.campaign.name}
                      </Link>
                    )}
                  </td>
                  <td>
                    <div className="space-y-1">
                      <BroadcastStatusBadge status={b.status} />
                      {b.status === "SENDING" && (b.expanding ? <p className="text-xs text-ink-muted">Preparing…</p> : <MiniProgress done={b.sentCount + b.failedCount + b.cancelledCount} total={b.totalRecipients} />)}
                    </div>
                  </td>
                  <td className="tabular-nums">{nf.format(b.totalRecipients)}</td>
                  <td className="tabular-nums text-ink-muted">
                    {["SENDING", "COMPLETED", "CANCELLED", "FAILED"].includes(b.status) ? (
                      <>
                        <span className="text-ink">{nf.format(b.sentCount)}</span> / <span className="text-positive">{nf.format(b.deliveredCount)}</span> /{" "}
                        <span className={b.failedCount ? "text-danger" : ""}>{nf.format(b.failedCount)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="text-sm text-ink-muted">
                    {b.startedAt
                      ? `Started ${formatDateTime(b.startedAt)}`
                      : b.scheduledAt
                        ? `Scheduled ${formatDateTime(b.scheduledAt)}`
                        : b.status === "PENDING_APPROVAL"
                          ? "After approval"
                          : formatDateTime(b.createdAt)}
                  </td>
                  <td className="text-sm text-ink-muted">{b.createdBy.name}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Panel>

      {editThreshold && threshold.data && <ThresholdModal current={threshold.data.threshold} onClose={() => setEditThreshold(false)} />}
    </div>
  );
}
