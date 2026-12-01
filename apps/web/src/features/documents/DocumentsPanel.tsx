import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { Button, ErrorNotice, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import UploadDocumentModal, { type DocumentOwner } from "./UploadDocumentModal";
import { DocumentStatusBadge, ExpiryText, FileIcon, ScanNote, useDownload } from "./shared";

/** Current documents of one customer, lead or ticket, with upload and download. */
export default function DocumentsPanel({ owner, description }: { owner: DocumentOwner; description?: string }) {
  const trpc = useTRPC();
  const can = useCan();
  const [uploading, setUploading] = useState(false);
  const filter = owner.kind === "customer" ? { customerId: owner.id } : owner.kind === "lead" ? { leadId: owner.id } : { ticketId: owner.id };
  const docs = useQuery({ ...trpc.documents.list.queryOptions({ view: "all", ...filter, page: 1, pageSize: 100 }), enabled: can("documents.read") });
  const download = useDownload();

  if (!can("documents.read")) return null;
  const items = docs.data?.items ?? [];
  return (
    <Panel>
      <PanelHeader
        title="Documents"
        description={description ?? "NRC, payslips, statements and other files. Each is virus-scanned and checked by a second person."}
        actions={
          can("documents.manage") && (
            <Button variant="secondary" onClick={() => setUploading(true)}>
              <Upload className="size-4" aria-hidden /> Upload
            </Button>
          )
        }
      />
      <ErrorNotice error={docs.error ?? download.error} className="mx-5 mt-4" />
      {docs.isPending ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="px-5 py-6 text-sm text-ink-muted">No documents yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
              <FileIcon mimeType={d.mimeType} />
              <div className="min-w-48 flex-1">
                <Link to={`/documents/${d.id}`} className="font-medium text-link hover:underline">
                  {d.category}
                </Link>
                <p className="truncate text-xs text-ink-muted" title={d.originalFilename}>
                  {d.originalFilename} · {formatDate(d.createdAt)}
                  {d.expiresAt && (
                    <>
                      {" · Expires "}
                      <ExpiryText doc={d} />
                    </>
                  )}
                </p>
              </div>
              <div className="flex flex-col items-end gap-0.5">
                <DocumentStatusBadge doc={d} />
                <ScanNote scanStatus={d.scanStatus} />
              </div>
              {d.scanStatus === "CLEAN" && (
                <button
                  type="button"
                  onClick={() => download.mutate({ id: d.id })}
                  disabled={download.isPending}
                  className="rounded-md p-1.5 text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-50"
                  aria-label={`Download ${d.originalFilename}`}
                  title="Download"
                >
                  <Download className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {uploading && <UploadDocumentModal owner={owner} onClose={() => setUploading(false)} />}
    </Panel>
  );
}
