import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileText, Settings2, Upload } from "lucide-react";
import { Button, EmptyState, ErrorNotice, PageHeader, Pagination, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import UploadDocumentModal from "./UploadDocumentModal";
import { DocumentStatusBadge, ExpiryText, FileIcon, ownerKindLabel, ownerPath, ScanNote } from "./shared";

const VIEWS = [
  { key: "all", label: "All" },
  { key: "pending", label: "Awaiting verification", count: "pending" },
  { key: "verified", label: "Verified" },
  { key: "attention", label: "Needs attention", count: "attention", alert: true },
  { key: "expiring", label: "Expiring soon", count: "expiring", alert: true },
  { key: "retention_due", label: "Retention review", count: "retentionDue" },
  { key: "archived", label: "Archived" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const EMPTY: Record<View, { title: string; description: string }> = {
  all: { title: "No documents yet", description: "Upload NRCs, payslips, statements and other files against a customer or lead so they're in one place and checked." },
  pending: { title: "Nothing waiting", description: "Every uploaded document has been checked." },
  verified: { title: "No verified documents", description: "Documents appear here once a second person has checked them." },
  attention: { title: "Nothing needs attention", description: "Rejected documents and files that failed the virus scan show up here." },
  expiring: { title: "Nothing expiring soon", description: "Documents whose own expiry date (e.g. a passport) is within 30 days show up here." },
  retention_due: { title: "Nothing due for review", description: "Documents past their retention date show up here for a decision on deletion." },
  archived: { title: "No archived documents", description: "Replaced and archived versions are kept here." },
};

export default function DocumentList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find((v) => v.key === params.get("view"))?.key ?? "all") as View;
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [branchId, setBranchId] = useState("");
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const q = useDebounced(search);

  const options = useQuery(trpc.documents.options.queryOptions());
  const branches = useQuery(trpc.branches.options.queryOptions());
  const counts = useQuery(trpc.documents.counts.queryOptions());
  const list = useQuery({
    ...trpc.documents.list.queryOptions({ view, search: q || undefined, category: category || undefined, branchId: branchId || undefined, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
  });
  const setView = (v: View) => (setPage(1), setParams(v === "all" ? {} : { view: v }, { replace: true }));

  return (
    <div>
      <PageHeader
        title="Documents"
        description="Customer and lead documents: virus-scanned, checked by a second person, and kept for the retention period."
        actions={
          <>
            {can("settings.manage") && (
              <Link to="/settings/documents" className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-ink-muted hover:bg-surface hover:text-ink">
                <Settings2 className="size-4" aria-hidden /> Types & retention
              </Link>
            )}
            {can("documents.manage") && (
              <Button onClick={() => setUploading(true)}>
                <Upload className="size-4" aria-hidden /> Upload
              </Button>
            )}
          </>
        }
      />

      <nav className="mb-4 flex gap-5 overflow-x-auto border-b border-line text-[15px]" aria-label="Document views">
        {VIEWS.map((v) => {
          const n = "count" in v ? counts.data?.[v.count] : undefined;
          return (
            <button
              key={v.key}
              type="button"
              onClick={() => setView(v.key)}
              className={cn(
                "-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 transition-colors",
                view === v.key ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
              )}
            >
              {v.label}
              {n != null && n > 0 && (
                <span className={cn("rounded-full px-1.5 text-xs font-semibold", "alert" in v ? "bg-red-50 text-danger" : "bg-surface text-ink-muted")}>{n}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-80">
          <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search file, customer or reference…" />
        </div>
        <Select aria-label="Document type" value={category} onChange={(e) => (setCategory(e.target.value), setPage(1))} className="w-64">
          <option value="">All document types</option>
          {options.data?.types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        {(branches.data?.length ?? 0) > 1 && (
          <Select aria-label="Branch" value={branchId} onChange={(e) => (setBranchId(e.target.value), setPage(1))} className="w-48">
            <option value="">All branches</option>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      <ErrorNotice error={list.error} className="mb-4" />
      <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {list.isPending ? (
          <Spinner />
        ) : list.data?.items.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-6" />}
            title={q || category || branchId ? "No matching documents" : EMPTY[view].title}
            description={q || category || branchId ? "Try another search or clear the filters." : EMPTY[view].description}
            action={
              can("documents.manage") && view === "all" && !q ? (
                <Button onClick={() => setUploading(true)}>
                  <Upload className="size-4" aria-hidden /> Upload
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table head={["Document", "Belongs to", "Status", view === "retention_due" ? "Keep until" : "Expires", "Uploaded"]} minWidth={980}>
              {list.data?.items.map((d) => (
                <tr key={d.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(`/documents/${d.id}`)}>
                  <td className="max-w-96">
                    <div className="flex items-start gap-2.5">
                      <FileIcon mimeType={d.mimeType} className="mt-0.5" />
                      <div className="min-w-0">
                        <Link to={`/documents/${d.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-link hover:text-navy">
                          {d.category}
                        </Link>
                        <p className="truncate text-[13px] text-ink-muted" title={d.originalFilename}>
                          {d.originalFilename}
                          {d.version > 1 && ` · v${d.version}`}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td>
                    {d.owner ? (
                      <>
                        <Link to={ownerPath(d.owner)} onClick={(e) => e.stopPropagation()} className="text-ink hover:text-link hover:underline">
                          {d.owner.name}
                        </Link>
                        <p className="text-[13px] text-ink-muted">
                          {ownerKindLabel[d.owner.kind]} · {d.branch?.name ?? "No branch"}
                        </p>
                      </>
                    ) : (
                      <span className="text-ink-muted">Not linked</span>
                    )}
                  </td>
                  <td>
                    <div className="flex flex-col items-start gap-1">
                      <DocumentStatusBadge doc={d} />
                      <ScanNote scanStatus={d.scanStatus} />
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-sm">
                    {view === "retention_due" ? <span className="font-medium text-amber-700">{formatDate(d.retainUntil)}</span> : <ExpiryText doc={d} />}
                  </td>
                  <td className="whitespace-nowrap">
                    <p className="text-ink">{formatDate(d.createdAt)}</p>
                    <p className="text-[13px] text-ink-muted">{d.uploadedBy.name}</p>
                  </td>
                </tr>
              ))}
            </Table>
            {list.data && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </div>

      {uploading && <UploadDocumentModal onClose={() => setUploading(false)} onUploaded={(id) => navigate(`/documents/${id}`)} />}
    </div>
  );
}
