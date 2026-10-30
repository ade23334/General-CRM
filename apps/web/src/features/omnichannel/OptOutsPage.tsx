import { useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { formatMsisdn } from "@mfcrm/contracts";
import { Ban, Plus } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Pagination, Panel, PanelHeader, SearchInput, Select, Spinner, Table, Textarea } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { ChannelIcon, channelLabel, useInvalidateOmni } from "./shared";

const SOURCE_LABELS: Record<string, string> = { INBOUND_KEYWORD: "Replied with a keyword", STAFF: "Set by staff", IMPORT: "Imported" };

type Change = { channel: "SMS" | "WHATSAPP"; address: string; status: "OPTED_IN" | "OPTED_OUT" };

function ConsentModal({ initial, onClose }: { initial: Change; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateOmni();
  const [form, setForm] = useState({ ...initial, reason: "" });
  const set = useMutation(trpc.omnichannel.inbox.consent.set.mutationOptions({ onSuccess: () => (invalidate(), onClose()) }));
  const optOut = form.status === "OPTED_OUT";
  return (
    <Modal
      open
      onClose={onClose}
      title={optOut ? "Opt out a number" : "Re-subscribe a number"}
      description={optOut ? "They won't receive bulk or marketing messages on this channel." : "Only do this if the person asked to receive messages again."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={optOut ? "danger" : "primary"} loading={set.isPending} disabled={form.reason.trim().length < 3 || form.address.trim().length < 7} onClick={() => set.mutate(form)}>
            {optOut ? "Opt out" : "Re-subscribe"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <Field label="Phone number" required>
            <Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} disabled={!!initial.address} placeholder="0971234567" />
          </Field>
          <Field label="Channel">
            <Select value={form.channel} disabled={!!initial.address} onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value as Change["channel"] }))}>
              <option value="SMS">SMS</option>
              <option value="WHATSAPP">WhatsApp</option>
            </Select>
          </Field>
        </div>
        <Field label="Reason" required hint="Recorded in the audit log.">
          <Textarea value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} className="min-h-16" placeholder="e.g. Asked at branch counter" />
        </Field>
        <ErrorNotice error={set.error} />
      </div>
    </Modal>
  );
}

export default function OptOutsPage() {
  const trpc = useTRPC();
  const can = useCan();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"OPTED_OUT" | "OPTED_IN" | "ALL">("OPTED_OUT");
  const [change, setChange] = useState<Change | null>(null);
  const term = useDebounced(search.trim());
  const list = useQuery({ ...trpc.omnichannel.inbox.consent.list.queryOptions({ page, pageSize: 25, search: term || undefined, status }), placeholderData: keepPreviousData });
  const manage = can("communications.manage");

  return (
    <Panel>
      <PanelHeader
        title="Opt-outs"
        description="Numbers that replied STOP or were opted out by staff. They never receive bulk or marketing messages."
        actions={
          manage && (
            <Button variant="secondary" onClick={() => setChange({ channel: "SMS", address: "", status: "OPTED_OUT" })}>
              <Plus className="size-4" aria-hidden /> Add opt-out
            </Button>
          )
        }
      />
      <div className="flex flex-wrap gap-3 border-b border-line px-5 py-3">
        <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search number" />
        <Select aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value as typeof status), setPage(1))} className="w-auto">
          <option value="OPTED_OUT">Opted out</option>
          <option value="OPTED_IN">Re-subscribed</option>
          <option value="ALL">All changes</option>
        </Select>
      </div>
      {list.isPending ? (
        <Spinner />
      ) : list.isError ? (
        <ErrorNotice error={list.error} className="m-5" />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={<Ban className="size-8" />} title="No opt-outs" description="When someone replies STOP, their number appears here." />
      ) : (
        <>
          <Table head={["Number", "Channel", "Status", "Source", "Reason", "When", ""]} minWidth={860}>
            {list.data.items.map((r) => (
              <tr key={r.id}>
                <td className="font-medium text-ink">{formatMsisdn(r.address)}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <ChannelIcon channel={r.channel} /> {channelLabel(r.channel)}
                  </span>
                </td>
                <td>{r.status === "OPTED_OUT" ? <Badge tone="red">Opted out</Badge> : <Badge tone="green">Subscribed</Badge>}</td>
                <td className="text-ink-muted">
                  {SOURCE_LABELS[r.source] ?? r.source}
                  {r.changedBy ? ` · ${r.changedBy}` : ""}
                </td>
                <td className="max-w-xs text-ink-muted">{r.reason ?? "—"}</td>
                <td className="whitespace-nowrap text-ink-muted">{formatDateTime(r.changedAt)}</td>
                <td className="text-right">
                  {manage && (
                    <Button variant="ghost" size="sm" onClick={() => setChange({ channel: r.channel, address: r.address, status: r.status === "OPTED_OUT" ? "OPTED_IN" : "OPTED_OUT" })}>
                      {r.status === "OPTED_OUT" ? "Re-subscribe" : "Opt out"}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
      {change && <ConsentModal initial={change} onClose={() => setChange(null)} />}
    </Panel>
  );
}
