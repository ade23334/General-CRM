import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Upload, X } from "lucide-react";
import { Button, ErrorNotice, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { toDateInput } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { RecordPicker } from "@/features/tasks/TaskFormModal";
import { FileIcon, formatBytes, UploadError, uploadDocument, useInvalidateDocuments, type DocumentItem } from "./shared";

export type DocumentOwner = { kind: "customer" | "lead" | "ticket"; id: string; name: string };

const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

/**
 * Upload a document for a customer, lead or ticket, or a new version of an existing document.
 * With no fixed owner (from the Documents page) the user picks a customer or lead.
 */
export default function UploadDocumentModal({
  owner: fixedOwner,
  replaces,
  onClose,
  onUploaded,
}: {
  owner?: DocumentOwner;
  replaces?: DocumentItem;
  onClose: () => void;
  onUploaded?: (id: string) => void;
}) {
  const trpc = useTRPC();
  const invalidate = useInvalidateDocuments();
  const options = useQuery(trpc.documents.options.queryOptions());

  const [kind, setKind] = useState<"customer" | "lead">("customer");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState(replaces?.category ?? "");
  const [description, setDescription] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);
  const [fileError, setFileError] = useState<string>();

  const owner: DocumentOwner | null = fixedOwner ?? (picked ? { kind, ...picked } : null);
  const maxBytes = options.data?.maxBytes ?? 10 * 1024 * 1024;

  function choose(f: File | undefined | null) {
    setFileError(undefined);
    if (!f) return;
    const okType = /\.(pdf|jpe?g|png)$/i.test(f.name) || ["application/pdf", "image/jpeg", "image/png"].includes(f.type);
    if (!okType) return setFileError("Only PDF, JPEG and PNG files can be uploaded.");
    if (f.size > maxBytes) return setFileError(`This file is ${formatBytes(f.size)}. The limit is ${formatBytes(maxBytes)}; scan at a lower resolution or split it.`);
    if (f.size === 0) return setFileError("This file is empty.");
    setFile(f);
  }

  async function submit() {
    setError(null);
    if (!file) return setFileError("Choose a file to upload.");
    if (!replaces && !owner) return setError(new UploadError("Choose who the document belongs to.", { customerId: ["Choose who the document belongs to."] }));
    setBusy(true);
    try {
      const res = await uploadDocument(file, {
        ...(replaces
          ? { replacesId: replaces.id }
          : owner!.kind === "customer"
            ? { customerId: owner!.id }
            : owner!.kind === "lead"
              ? { leadId: owner!.id }
              : { ticketId: owner!.id }),
        category,
        description: description.trim() || undefined,
        expiresAt: expiresAt ? new Date(`${expiresAt}T00:00:00.000Z`) : undefined,
      });
      await invalidate();
      onUploaded?.(res.document.id);
      onClose();
    } catch (err) {
      setError(err instanceof UploadError ? err : new UploadError("Upload failed. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const fe = error?.fieldErrors ?? {};
  return (
    <Modal
      open
      onClose={onClose}
      title={replaces ? "Upload a new version" : "Upload document"}
      description={
        replaces
          ? `Replaces version ${replaces.version} of “${replaces.originalFilename}”. The old version is archived and kept.`
          : fixedOwner
            ? `For ${fixedOwner.name}`
            : "PDF, JPEG or PNG, up to 10 MB. Files are virus-scanned, then checked by a second person."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            <Upload className="size-4" aria-hidden /> Upload
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ErrorNotice error={error && !Object.keys(fe).length ? error : null} />

        {!replaces && !fixedOwner && (
          <Field label="Belongs to" htmlFor="doc-owner-kind" error={fe.customerId?.[0] ?? fe.leadId?.[0]}>
            <div className="space-y-2">
              <Select
                id="doc-owner-kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as "customer" | "lead");
                  setPicked(null);
                }}
                className="w-40"
              >
                <option value="customer">Customer</option>
                <option value="lead">Lead</option>
              </Select>
              <RecordPicker kind={kind} value={picked} onChange={setPicked} />
            </div>
          </Field>
        )}

        <Field label="File" htmlFor="doc-file" error={fileError ?? fe.file?.[0]}>
          {file ? (
            <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2.5">
              <FileIcon mimeType={file.type} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{file.name}</p>
                <p className="text-xs text-ink-muted">{formatBytes(file.size)}</p>
              </div>
              <button type="button" onClick={() => setFile(null)} className="text-ink-muted hover:text-ink" aria-label="Remove file">
                <X className="size-4" />
              </button>
            </div>
          ) : (
            <label
              htmlFor="doc-file"
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                choose(e.dataTransfer.files[0]);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center text-sm transition-colors",
                dragging ? "border-navy bg-brand-tint" : "border-line hover:border-ink-muted",
              )}
            >
              <Upload className="size-5 text-ink-muted" aria-hidden />
              <span className="font-medium text-link">Choose a file</span>
              <span className="text-ink-muted">or drag it here · PDF, JPEG or PNG · up to {formatBytes(maxBytes)}</span>
            </label>
          )}
          <input
            id="doc-file"
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </Field>

        <Field label="Document type" htmlFor="doc-category" error={fe.category?.[0]}>
          <Select id="doc-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Choose…</option>
            {options.data?.types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            {category && options.data && !options.data.types.includes(category) && <option value={category}>{category} (retired)</option>}
          </Select>
        </Field>

        <Field label="Expiry date" htmlFor="doc-expiry" hint="Only for documents that expire, such as a passport or a tax clearance certificate." error={fe.expiresAt?.[0]}>
          <Input id="doc-expiry" type="date" min={toDateInput(new Date())} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="w-48" />
        </Field>

        <Field label="Note" htmlFor="doc-note" hint="Optional, e.g. “Statements for March to May”." error={fe.description?.[0]}>
          <Textarea id="doc-note" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
