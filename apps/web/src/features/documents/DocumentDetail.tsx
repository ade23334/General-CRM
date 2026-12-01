import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Archive, ArrowLeft, BadgeCheck, Download, Info, Pencil, RefreshCw, Trash2, Upload, XCircle } from "lucide-react";
import { Badge, Button, DetailList, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { formatDate, formatDateTime, toDateInput } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import UploadDocumentModal from "./UploadDocumentModal";
import {
  DocumentStatusBadge,
  ExpiryText,
  FileIcon,
  formatBytes,
  ownerKindLabel,
  ownerPath,
  ScanBadge,
  useDownload,
  useInvalidateDocuments,
  type DocumentDetailData,
  type DocumentItem,
} from "./shared";

function BackLink() {
  return (
    <Link to="/documents" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Documents
    </Link>
  );
}

type ModalKind = null | "reject" | "edit" | "replace" | "archive" | "dispose";

export default function DocumentDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const invalidate = useInvalidateDocuments();
  const [modal, setModal] = useState<ModalKind>(null);
  const detail = useQuery({
    ...trpc.documents.get.queryOptions({ id }),
    // Keep checking while the virus scan runs.
    refetchInterval: (q) => (q.state.data?.document.scanStatus === "PENDING" ? 3000 : false),
  });
  const download = useDownload();
  const verify = useMutation(trpc.documents.verify.mutationOptions({ onSuccess: () => invalidate() }));
  const rescan = useMutation(trpc.documents.rescan.mutationOptions({ onSuccess: () => invalidate() }));

  if (detail.isPending) return <Spinner />;
  if (detail.isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackLink />
        <ErrorNotice error={detail.error} className="mt-4" />
      </div>
    );
  }

  const { document: d, versions, history, scanDetail } = detail.data;
  const live = !d.archivedAt && !d.disposedAt;
  const canManage = can("documents.manage");
  const uploadedByMe = !d.canVerify && can("documents.verify") && d.status === "PENDING_VERIFICATION" && live && d.scanStatus === "CLEAN";
  const newest = versions[0];

  return (
    <div className="mx-auto max-w-[1200px]">
      <BackLink />

      <header className="mt-3 rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
        <div className="flex flex-wrap items-start gap-x-5 gap-y-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-surface">
            <FileIcon mimeType={d.mimeType} className="size-6" />
          </span>
          <div className="min-w-56 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-heading">{d.category}</h1>
              <DocumentStatusBadge doc={d} />
              {!(d.disposedAt && d.scanStatus === "CLEAN") && <ScanBadge scanStatus={d.scanStatus} />}
              {d.version > 1 && <Badge>Version {d.version}</Badge>}
            </div>
            <p className="mt-1 break-all text-sm text-ink-muted">
              {d.originalFilename} · {formatBytes(d.sizeBytes)}
            </p>
            {d.owner && (
              <p className="mt-1 text-sm">
                <span className="text-ink-muted">{ownerKindLabel[d.owner.kind]}: </span>
                <Link to={ownerPath(d.owner)} className="font-medium text-link hover:underline">
                  {d.owner.name}
                </Link>
                <span className="font-mono text-xs text-ink-muted"> {d.owner.reference}</span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {d.scanStatus === "CLEAN" && !d.disposedAt && (
              <Button variant="secondary" onClick={() => download.mutate({ id: d.id })} loading={download.isPending}>
                <Download className="size-4" aria-hidden /> Download
              </Button>
            )}
            {d.canVerify && (
              <>
                <Button variant="secondary" onClick={() => setModal("reject")}>
                  <XCircle className="size-4" aria-hidden /> Reject
                </Button>
                <Button onClick={() => verify.mutate({ id: d.id })} loading={verify.isPending}>
                  <BadgeCheck className="size-4" aria-hidden /> Verify
                </Button>
              </>
            )}
          </div>
        </div>

        <ErrorNotice error={download.error ?? verify.error ?? rescan.error} className="mt-4" />

        {!live && newest && newest.id !== d.id && (
          <Notice tone="info">
            This is an older version.{" "}
            <Link to={`/documents/${newest.id}`} className="font-medium text-link hover:underline">
              Open version {newest.version}
            </Link>
          </Notice>
        )}
        {uploadedByMe && <Notice tone="info">You uploaded this document, so someone else with verification rights must check it.</Notice>}
        {d.scanStatus === "PENDING" && <Notice tone="info">The virus scan is running. The file can be opened and verified once it finishes.</Notice>}
        {d.scanStatus === "INFECTED" && (
          <Notice tone="danger">
            The virus scan found a threat{scanDetail ? ` (${scanDetail})` : ""}. The file was deleted and can't be opened. Ask the customer for a clean copy and upload it again.
          </Notice>
        )}
        {d.scanStatus === "FAILED" && (
          <Notice tone="warning" action={canManage && <Button variant="secondary" onClick={() => rescan.mutate({ id: d.id })} loading={rescan.isPending}><RefreshCw className="size-4" aria-hidden /> Scan again</Button>}>
            The virus scan couldn't finish{scanDetail ? `: ${scanDetail.replace(/^Scan failed: /, "")}` : "."} It is retried automatically for a day.
          </Notice>
        )}
        {(d.status === "REJECTED" || d.status === "REQUIRES_RESUBMISSION") && d.rejectionReason && (
          <Notice tone={d.status === "REJECTED" ? "danger" : "warning"}>
            <strong>{d.status === "REJECTED" ? "Rejected" : "Resubmission needed"}</strong> by {d.verifiedBy?.name} on {formatDate(d.verifiedAt)}: {d.rejectionReason}
          </Notice>
        )}
        {d.retentionDue && (
          <Notice tone="warning">
            The retention period ended on {formatDate(d.retainUntil)}. {can("documents.dispose") ? "Review it and delete the file if it is no longer needed." : "Someone with disposal rights will review it."}
          </Notice>
        )}
      </header>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader
              title="Details"
              actions={
                canManage &&
                live && (
                  <Button variant="secondary" onClick={() => setModal("edit")}>
                    <Pencil className="size-4" aria-hidden /> Edit
                  </Button>
                )
              }
            />
            <div className="p-5">
              <DetailList
                items={[
                  { label: "Document type", value: d.category },
                  { label: "Expiry date", value: <ExpiryText doc={d} /> },
                  { label: "Note", value: d.description },
                  { label: "Branch", value: d.branch?.name },
                  { label: "Uploaded", value: `${formatDateTime(d.createdAt)} by ${d.uploadedBy.name}` },
                  {
                    label: d.status === "VERIFIED" ? "Verified" : d.verifiedBy ? "Checked" : "Verified",
                    value: d.verifiedBy ? `${formatDateTime(d.verifiedAt)} by ${d.verifiedBy.name}` : <span className="text-ink-muted">Not yet</span>,
                  },
                  { label: "Keep until", value: d.retainUntil ? formatDate(d.retainUntil) : <span className="text-ink-muted">While the customer relationship lasts</span> },
                  ...(d.disposedAt ? [{ label: "File deleted", value: formatDateTime(d.disposedAt) }] : []),
                ]}
              />
            </div>
          </Panel>

          {versions.length > 1 && (
            <Panel>
              <PanelHeader title="Versions" description="Each new upload replaces the previous one; older versions are archived and kept." />
              <ul className="divide-y divide-line">
                {versions.map((v) => (
                  <li key={v.id} className={cn("flex items-center gap-3 px-5 py-3 text-sm", v.id === d.id && "bg-surface/60")}>
                    <span className="w-8 shrink-0 font-semibold text-ink">v{v.version}</span>
                    <div className="min-w-0 flex-1">
                      {v.id === d.id ? (
                        <span className="font-medium text-ink">{v.originalFilename}</span>
                      ) : (
                        <Link to={`/documents/${v.id}`} className="font-medium text-link hover:underline">
                          {v.originalFilename}
                        </Link>
                      )}
                      <p className="text-xs text-ink-muted">
                        {formatDate(v.createdAt)} · {v.uploadedBy.name}
                      </p>
                    </div>
                    <DocumentStatusBadge doc={v} />
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel>
            <PanelHeader title="History" />
            <HistoryList history={history} />
          </Panel>
        </div>

        <aside className="space-y-4">
          {canManage && live && (
            <Panel>
              <PanelHeader title="Actions" />
              <div className="grid gap-2 p-4">
                {!d.replacedById && (
                  <Button variant="secondary" onClick={() => setModal("replace")} className="justify-start">
                    <Upload className="size-4" aria-hidden /> Upload a new version
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setModal("archive")} className="justify-start">
                  <Archive className="size-4" aria-hidden /> Archive
                </Button>
              </div>
            </Panel>
          )}
          {can("documents.dispose") && d.retentionDue && (
            <Panel>
              <PanelHeader title="Retention review" description="Deleting removes the file for good. The record of the document stays." />
              <div className="p-4">
                <Button variant="danger" onClick={() => setModal("dispose")} className="w-full justify-center">
                  <Trash2 className="size-4" aria-hidden /> Delete file permanently
                </Button>
              </div>
            </Panel>
          )}
          <Panel>
            <div className="flex gap-3 p-4 text-sm text-ink-muted">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>Downloads use a link that works for 60 seconds, and each one is recorded in the history.</p>
            </div>
          </Panel>
        </aside>
      </div>

      {modal === "reject" && <RejectModal doc={d} onClose={() => setModal(null)} />}
      {modal === "edit" && <EditModal doc={d} onClose={() => setModal(null)} />}
      {modal === "archive" && <ReasonModal kind="archive" doc={d} onClose={() => setModal(null)} />}
      {modal === "dispose" && <ReasonModal kind="dispose" doc={d} onClose={() => setModal(null)} />}
      {modal === "replace" && <UploadDocumentModal replaces={d} onClose={() => setModal(null)} onUploaded={(newId) => navigate(`/documents/${newId}`)} />}
    </div>
  );
}

function Notice({ tone, children, action }: { tone: "info" | "warning" | "danger"; children: React.ReactNode; action?: React.ReactNode }) {
  const styles = { info: "border-blue-200 bg-blue-50 text-blue-900", warning: "border-amber-200 bg-amber-50 text-amber-900", danger: "border-red-200 bg-red-50 text-red-900" }[tone];
  const Icon = tone === "info" ? Info : AlertTriangle;
  return (
    <div className={cn("mt-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm", styles)} role={tone === "info" ? "status" : "alert"}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}

const ACTION_LABELS: Record<string, string> = {
  "document.uploaded": "Uploaded",
  "document.scanned": "Virus scan finished",
  "document.downloaded": "Downloaded",
  "document.updated": "Details changed",
  "document.verified": "Verified",
  "document.rejected": "Rejected",
  "document.archived": "Archived",
  "document.expired": "Marked expired",
  "document.retention_set": "Retention date changed",
  "document.disposed": "File deleted",
};

function historyDetail(h: DocumentDetailData["history"][number]) {
  const m = h.metadata ?? {};
  const a = h.after ?? {};
  if (h.action === "document.scanned") return String(a.scanStatus ?? "").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  if (h.action === "document.rejected") return `${m.requestResubmission ? "Resubmission requested" : "Not acceptable"}: ${m.reason}`;
  if (h.action === "document.archived" || h.action === "document.disposed") return m.reason ? String(m.reason) : null;
  if (h.action === "document.retention_set") return a.retainUntil ? `Keep until ${formatDate(String(a.retainUntil))}` : "Cleared (relationship active again)";
  if (h.action === "document.uploaded" && a.version && Number(a.version) > 1) return `Version ${a.version}`;
  if (h.action === "document.updated") {
    const names: Record<string, string> = { category: "type", description: "note", expiresAt: "expiry date", status: "status" };
    return `Changed ${Object.keys(a).map((k) => names[k] ?? k).join(", ")}`;
  }
  return null;
}

function HistoryList({ history }: { history: DocumentDetailData["history"] }) {
  if (history.length === 0) return <p className="px-5 py-4 text-sm text-ink-muted">No history yet.</p>;
  return (
    <ol className="divide-y divide-line">
      {[...history].reverse().map((h) => {
        const detail = historyDetail(h);
        return (
          <li key={h.id} className="flex gap-3 px-5 py-3 text-sm">
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", h.severity === "CRITICAL" ? "bg-danger" : h.severity === "WARNING" ? "bg-amber-500" : "bg-line")} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-ink">
                <span className="font-medium">{ACTION_LABELS[h.action] ?? h.action}</span>
                <span className="text-ink-muted"> · {h.actor}</span>
              </p>
              {detail && <p className="text-ink-muted">{detail}</p>}
            </div>
            <time className="shrink-0 text-xs text-ink-muted" dateTime={new Date(h.createdAt).toISOString()}>
              {formatDateTime(h.createdAt)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}

function RejectModal({ doc, onClose }: { doc: DocumentItem; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateDocuments();
  const [reason, setReason] = useState("");
  const [resubmit, setResubmit] = useState(true);
  const reject = useMutation(trpc.documents.reject.mutationOptions({ onSuccess: async () => (await invalidate(), onClose()) }));
  return (
    <Modal
      open
      onClose={onClose}
      title="Reject document"
      description={`${doc.category} · ${doc.originalFilename}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={reject.isPending} onClick={() => reject.mutate({ id: doc.id, reason, requestResubmission: resubmit })}>
            Reject
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={reject.error} />
        <Field label="What is wrong with it?" htmlFor="reject-reason" hint="The uploader sees this, so be specific, e.g. “Photo is blurred; NRC number can't be read”.">
          <Textarea id="reject-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium text-ink">Next step</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="resubmit" checked={resubmit} onChange={() => setResubmit(true)} className="mt-1" />
            <span>
              <span className="font-medium text-ink">Ask for a new copy</span>
              <span className="block text-ink-muted">The customer should bring a clearer or correct document.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="resubmit" checked={!resubmit} onChange={() => setResubmit(false)} className="mt-1" />
            <span>
              <span className="font-medium text-ink">Reject outright</span>
              <span className="block text-ink-muted">The document is not acceptable (e.g. it isn't genuine); no new copy is expected.</span>
            </span>
          </label>
        </fieldset>
      </div>
    </Modal>
  );
}

function EditModal({ doc, onClose }: { doc: DocumentItem; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateDocuments();
  const options = useQuery(trpc.documents.options.queryOptions());
  const [category, setCategory] = useState(doc.category);
  const [description, setDescription] = useState(doc.description ?? "");
  const [expiresAt, setExpiresAt] = useState(toDateInput(doc.expiresAt));
  const save = useMutation(trpc.documents.update.mutationOptions({ onSuccess: async () => (await invalidate(), onClose()) }));
  const recheck = doc.status === "VERIFIED" && (category !== doc.category || expiresAt !== toDateInput(doc.expiresAt));
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit document details"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            onClick={() =>
              save.mutate({
                id: doc.id,
                category,
                description: description.trim() || null,
                expiresAt: expiresAt ? new Date(`${expiresAt}T00:00:00.000Z`) : null,
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={save.error} />
        <Field label="Document type" htmlFor="edit-category">
          <Select id="edit-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {options.data?.types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            {options.data && !options.data.types.includes(doc.category) && <option value={doc.category}>{doc.category} (retired)</option>}
          </Select>
        </Field>
        <Field label="Expiry date" htmlFor="edit-expiry">
          <Input id="edit-expiry" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="w-48" />
        </Field>
        <Field label="Note" htmlFor="edit-note">
          <Textarea id="edit-note" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        {recheck && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Changing the type or expiry date of a verified document sends it back for verification.</p>}
      </div>
    </Modal>
  );
}

function ReasonModal({ kind, doc, onClose }: { kind: "archive" | "dispose"; doc: DocumentItem; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateDocuments();
  const [reason, setReason] = useState("");
  const opts = { onSuccess: async () => (await invalidate(), onClose()) };
  const archive = useMutation(trpc.documents.archive.mutationOptions(opts));
  const dispose = useMutation(trpc.documents.dispose.mutationOptions(opts));
  const m = kind === "archive" ? archive : dispose;
  return (
    <Modal
      open
      onClose={onClose}
      title={kind === "archive" ? "Archive document" : "Delete file permanently"}
      description={
        kind === "archive"
          ? "Archived documents leave the active lists but are kept until their retention review."
          : `The file is removed from storage and can't be recovered. The record (type, dates, who handled it) is kept.`
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={kind === "dispose" ? "danger" : "primary"} loading={m.isPending} onClick={() => m.mutate({ id: doc.id, reason })}>
            {kind === "archive" ? "Archive" : "Delete file"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={m.error} />
        <Field label="Reason" htmlFor="reason" hint={kind === "archive" ? "e.g. “Uploaded to the wrong customer”." : "Recorded in the audit log, e.g. “Retention period ended; no open matters”."}>
          <Textarea id="reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </div>
    </Modal>
  );
}
