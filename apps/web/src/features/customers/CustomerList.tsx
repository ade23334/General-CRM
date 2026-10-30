import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Users } from "lucide-react";
import { CUSTOMER_STATUSES, type CustomerStatus, type CustomerType } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, PageHeader, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDate, humanize } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { customerStatusTone } from "./shared";

export default function CustomerList() {
  const trpc = useTRPC();
  const can = useCan();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<CustomerStatus | "">("");
  const [customerType, setCustomerType] = useState<CustomerType | "">("");
  const [ownerId, setOwnerId] = useState("");
  const [tagId, setTagId] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search);

  const users = useQuery(trpc.users.options.queryOptions());
  const tags = useQuery(trpc.settings.tagOptions.queryOptions());
  const customers = useQuery({
    ...trpc.customers.list.queryOptions({
      page,
      pageSize: 25,
      search: debouncedSearch || undefined,
      status: status || undefined,
      customerType: customerType || undefined,
      ownerId: ownerId || undefined,
      tagId: tagId || undefined,
    }),
    placeholderData: keepPreviousData,
  });

  const resetPage = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  const filtered = !!(debouncedSearch || status || customerType || ownerId || tagId);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        title="Customers"
        description="Everyone the institution has a relationship with."
        actions={
          can("customers.manage") && (
            <Link to="new">
              <Button>
                <Plus className="size-4" aria-hidden /> New customer
              </Button>
            </Link>
          )
        }
      />

      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <SearchInput value={search} onChange={resetPage(setSearch)} placeholder="Search name, phone, email, reference…" />
          <Select aria-label="Status" value={status} onChange={(e) => resetPage(setStatus)(e.target.value as CustomerStatus | "")} className="w-auto">
            <option value="">All statuses</option>
            {CUSTOMER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select aria-label="Type" value={customerType} onChange={(e) => resetPage(setCustomerType)(e.target.value as CustomerType | "")} className="w-auto">
            <option value="">All types</option>
            <option value="INDIVIDUAL">Individual</option>
            <option value="BUSINESS">Business</option>
          </Select>
          <Select aria-label="Owner" value={ownerId} onChange={(e) => resetPage(setOwnerId)(e.target.value)} className="w-auto">
            <option value="">All owners</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
          {tags.data && tags.data.length > 0 && (
            <Select aria-label="Tag" value={tagId} onChange={(e) => resetPage(setTagId)(e.target.value)} className="w-auto">
              <option value="">Any tag</option>
              {tags.data.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </div>

        {customers.isPending ? (
          <Spinner />
        ) : customers.isError ? (
          <div className="p-5">
            <ErrorNotice error={customers.error} />
          </div>
        ) : customers.data.items.length === 0 ? (
          <EmptyState
            icon={<Users className="size-7" />}
            title={filtered ? "No customers match these filters" : "No customers yet"}
            description={filtered ? "Try a different search or clear the filters." : "Customers appear here when leads are converted, or you can add one directly."}
          />
        ) : (
          <>
            <Table head={["Customer", "Type", "Status", "Contact", "Owner", "Profile", "Since"]} minWidth={900}>
              {customers.data.items.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-surface/60" onClick={() => navigate(c.id)}>
                  <td>
                    <Link to={c.id} onClick={(e) => e.stopPropagation()} className="font-medium text-link hover:underline">
                      {c.name}
                    </Link>
                    <p className="text-xs text-ink-muted">{c.reference}</p>
                    {c.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {c.tags.map((t) => (
                          <Badge key={t.id} tone="blue">
                            {t.name}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="text-ink-muted">{c.customerType === "BUSINESS" ? "Business" : "Individual"}</td>
                  <td>
                    <Badge tone={customerStatusTone[c.status]}>{humanize(c.status)}</Badge>
                  </td>
                  <td className="text-ink-muted">
                    {c.primaryPhone ?? "—"}
                    {c.primaryEmail && <p className="text-xs">{c.primaryEmail}</p>}
                  </td>
                  <td className="text-ink-muted">{c.owner?.name ?? "Unassigned"}</td>
                  <td>
                    <CompletenessBar value={c.profileCompleteness} />
                  </td>
                  <td className="text-ink-muted">{formatDate(c.createdAt)}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={customers.data.page} pageSize={customers.data.pageSize} total={customers.data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </div>
  );
}

export function CompletenessBar({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2" title={`Profile ${value}% complete`}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-chart-track">
        <div className={`h-full rounded-full ${value >= 80 ? "bg-positive" : value >= 50 ? "bg-chart-3" : "bg-[#d99a2b]"}`} style={{ width: `${value}%` }} />
      </div>
      <span className="text-xs tabular-nums text-ink-muted">{value}%</span>
    </div>
  );
}
