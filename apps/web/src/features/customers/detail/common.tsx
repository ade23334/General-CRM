import { useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { Pencil, Trash2 } from "lucide-react";
import type { AppRouter } from "@mfcrm/api/router";
import type { IdentifierType } from "@mfcrm/contracts";
import { useTRPC } from "@/lib/trpc";

export type CustomerData = inferRouterOutputs<AppRouter>["customers"]["get"];
export type ContactRow = CustomerData["contacts"][number];
export type AddressRow = CustomerData["addresses"][number];
export type IdentifierRow = CustomerData["identifiers"][number];

export function useInvalidateCustomers() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(trpc.customers.pathFilter());
}

export const identifierLabel: Record<IdentifierType, string> = {
  NATIONAL_ID: "NRC",
  PASSPORT: "Passport",
  BUSINESS_REGISTRATION: "Business registration (PACRA)",
  TAX_ID: "TPIN",
  OTHER: "Other",
};

export const addressText = (a: AddressRow) => [a.line1, a.line2, a.city, a.province, a.countryCode].filter(Boolean).join(", ");

export function RowActions({ onEdit, onRemove }: { onEdit: () => void; onRemove: () => void }) {
  return (
    <div className="flex shrink-0 gap-1">
      <button onClick={onEdit} className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink" aria-label="Edit">
        <Pencil className="size-4" />
      </button>
      <button onClick={onRemove} className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-red-50 hover:text-danger" aria-label="Remove">
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}

/** Small uppercase label + value, as used in the overview cards. */
export function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <div className="mt-1 text-sm font-medium text-ink">{children ?? <span className="font-normal text-ink-muted">Not provided</span>}</div>
    </div>
  );
}
