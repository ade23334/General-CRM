import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import { AlertTriangle, CalendarClock, FileImage, FileText, ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";
import { DOCUMENT_SCAN_LABELS, DOCUMENT_STATUS_LABELS, type DocumentScanStatus, type DocumentStatus, type DocumentUploadMeta } from "@mfcrm/contracts";
import { Badge, type BadgeTone } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type DocumentsOut = inferRouterOutputs<AppRouter>["documents"];
export type DocumentItem = DocumentsOut["list"]["items"][number];
export type DocumentDetailData = DocumentsOut["get"];

const statusTone: Record<DocumentStatus, BadgeTone> = {
  PENDING_VERIFICATION: "blue",
  VERIFIED: "green",
  REJECTED: "red",
  REQUIRES_RESUBMISSION: "amber",
  EXPIRED: "amber",
  ARCHIVED: "neutral",
};

export function DocumentStatusBadge({ doc }: { doc: Pick<DocumentItem, "status" | "disposedAt"> }) {
  if (doc.disposedAt) return <Badge tone="neutral">File deleted</Badge>;
  return <Badge tone={statusTone[doc.status]}>{DOCUMENT_STATUS_LABELS[doc.status]}</Badge>;
}

/** Virus-scan state; only shown when it isn't simply "clean". */
export function ScanNote({ scanStatus, className }: { scanStatus: DocumentScanStatus; className?: string }) {
  if (scanStatus === "CLEAN") return null;
  const Icon = scanStatus === "PENDING" ? ShieldQuestion : ShieldAlert;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", scanStatus === "PENDING" ? "text-ink-muted" : "text-danger", className)}>
      <Icon className="size-3.5" aria-hidden /> {DOCUMENT_SCAN_LABELS[scanStatus]}
    </span>
  );
}

export function ScanBadge({ scanStatus }: { scanStatus: DocumentScanStatus }) {
  const tone: BadgeTone = scanStatus === "CLEAN" ? "green" : scanStatus === "PENDING" ? "neutral" : "red";
  const Icon = scanStatus === "CLEAN" ? ShieldCheck : scanStatus === "PENDING" ? ShieldQuestion : ShieldAlert;
  return (
    <Badge tone={tone}>
      <span className="inline-flex items-center gap-1">
        <Icon className="size-3.5" aria-hidden /> {scanStatus === "CLEAN" ? "Virus scan: clean" : DOCUMENT_SCAN_LABELS[scanStatus]}
      </span>
    </Badge>
  );
}

/** Expiry of the document itself (e.g. a passport), with a warning when close or past. */
export function ExpiryText({ doc }: { doc: Pick<DocumentItem, "expiresAt" | "expiringSoon" | "status"> }) {
  if (!doc.expiresAt) return <span className="text-ink-muted">—</span>;
  if (doc.status === "EXPIRED") {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-danger">
        <AlertTriangle className="size-3.5" aria-hidden /> Expired {formatDate(doc.expiresAt)}
      </span>
    );
  }
  if (doc.expiringSoon) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-amber-700">
        <CalendarClock className="size-3.5" aria-hidden /> {formatDate(doc.expiresAt)}
      </span>
    );
  }
  return <span>{formatDate(doc.expiresAt)}</span>;
}

export function FileIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const Icon = mimeType.startsWith("image/") ? FileImage : FileText;
  return <Icon className={cn("size-5 shrink-0 text-ink-muted", className)} aria-hidden />;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const ownerKindLabel = { customer: "Customer", lead: "Lead", ticket: "Ticket" } as const;

export function ownerPath(owner: NonNullable<DocumentItem["owner"]>) {
  return owner.kind === "customer" ? `/customers/${owner.id}` : owner.kind === "lead" ? `/leads/${owner.id}` : `/support/${owner.id}`;
}

export class UploadError extends Error {
  constructor(
    message: string,
    public fieldErrors: Record<string, string[] | undefined> = {},
  ) {
    super(message);
  }
}

/** POST /api/documents (multipart). See docs/api-contracts.md §4.1. */
export async function uploadDocument(file: File, meta: Partial<DocumentUploadMeta>) {
  const body = new FormData();
  body.append("meta", JSON.stringify(meta));
  body.append("file", file);
  let res: Response;
  try {
    res = await fetch("/api/documents", { method: "POST", body, credentials: "include" });
  } catch {
    throw new UploadError("The upload didn't reach the server. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => null)) as { error?: { message?: string; fieldErrors?: Record<string, string[]> } } | null;
  if (!res.ok) throw new UploadError(json?.error?.message ?? `Upload failed (HTTP ${res.status}).`, json?.error?.fieldErrors);
  return json as unknown as { document: { id: string } };
}

/** Refreshes every documents query (lists, counts, panels, detail). */
export function useInvalidateDocuments() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: trpc.documents.pathKey() });
}

/** Asks for a 60-second link and starts the download. */
export function useDownload() {
  const trpc = useTRPC();
  return useMutation(
    trpc.documents.downloadUrl.mutationOptions({
      onSuccess: ({ url, filename }) => {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
    }),
  );
}
