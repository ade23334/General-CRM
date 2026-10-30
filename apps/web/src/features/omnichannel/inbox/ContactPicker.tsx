import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

export interface PickedContact {
  kind: "customer" | "lead";
  id: string;
  name: string;
  reference: string;
}

/** Search customers and leads by name, phone or reference. */
export default function ContactPicker({ onPick, autoFocus }: { onPick: (c: PickedContact) => void; autoFocus?: boolean }) {
  const trpc = useTRPC();
  const can = useCan();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const customers = useQuery({ ...trpc.customers.options.queryOptions({ search: term }), enabled: can("customers.read") && term.length >= 2 });
  const leads = useQuery({ ...trpc.leads.options.queryOptions({ search: term }), enabled: can("leads.read") && term.length >= 2 });
  const results: PickedContact[] = [
    ...(customers.data ?? []).map((c) => ({ kind: "customer" as const, id: c.id, name: c.name, reference: c.reference })),
    ...(leads.data ?? []).map((l) => ({ kind: "lead" as const, id: l.id, name: l.name, reference: l.reference })),
  ];
  return (
    <div>
      <Input autoFocus={autoFocus} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customers and leads by name, phone or reference" />
      {term.length >= 2 && (
        <ul className="mt-2 max-h-60 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {customers.isFetching || leads.isFetching ? <li className="px-3 py-2 text-sm text-ink-muted">Searching…</li> : null}
          {!customers.isFetching && !leads.isFetching && results.length === 0 && <li className="px-3 py-2 text-sm text-ink-muted">No matches.</li>}
          {results.map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              <button type="button" onClick={() => onPick(r)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface">
                <span className="truncate font-medium text-ink">{r.name}</span>
                <span className={cn("shrink-0 rounded px-1.5 text-[11px]", r.kind === "customer" ? "bg-brand-tint text-navy" : "bg-amber-50 text-amber-800")}>
                  {r.kind === "customer" ? "Customer" : "Lead"} · {r.reference}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
