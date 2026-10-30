// Dropdowns backed by Settings: services and admin-managed lookup lists.
// Shared by the Leads, Customers and Opportunities modules.
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LookupListKey, ServiceCategory } from "@mfcrm/contracts";
import { Input, Select } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";

const OTHER = "__other__";

export const serviceCategoryLabel: Record<ServiceCategory, string> = {
  LOAN: "Loans",
  SAVINGS: "Savings",
  INSURANCE: "Insurance",
  OTHER: "Other services",
};

export function useServices() {
  const trpc = useTRPC();
  return useQuery(trpc.settings.serviceOptions.queryOptions());
}

export function useLookup(listKey: LookupListKey) {
  const trpc = useTRPC();
  return useQuery(trpc.settings.lookupOptions.queryOptions({ listKey }));
}

type ServiceLimits = {
  currency: string | null;
  minAmount: string | null;
  maxAmount: string | null;
  minTermMonths: number | null;
  maxTermMonths: number | null;
};

/** "K 5,000 – K 250,000" or "up to K 100,000"; null when the service has no amount limits. */
export function amountLimitText(s: ServiceLimits) {
  const cur = s.currency ?? "ZMW";
  if (s.minAmount && s.maxAmount) return `${formatMoney(s.minAmount, cur)} – ${formatMoney(s.maxAmount, cur)}`;
  if (s.maxAmount) return `up to ${formatMoney(s.maxAmount, cur)}`;
  if (s.minAmount) return `from ${formatMoney(s.minAmount, cur)}`;
  return null;
}

export function termLimitText(s: ServiceLimits) {
  if (s.minTermMonths && s.maxTermMonths) return `${s.minTermMonths}–${s.maxTermMonths} months`;
  if (s.maxTermMonths) return `up to ${s.maxTermMonths} months`;
  if (s.minTermMonths) return `at least ${s.minTermMonths} months`;
  return null;
}

/** Service picker grouped by category. Keeps showing a current service that has since been deactivated. */
export function ServiceSelect({
  id,
  value,
  onChange,
  current,
  required,
}: {
  id?: string;
  value: string;
  onChange: (serviceId: string) => void;
  /** The record's existing service, so it still displays if it's no longer offered. */
  current?: { id: string; name: string } | null;
  required?: boolean;
}) {
  const services = useServices();
  const list = services.data ?? [];
  const groups = (Object.keys(serviceCategoryLabel) as ServiceCategory[])
    .map((category) => ({ category, items: list.filter((s) => s.category === category) }))
    .filter((g) => g.items.length > 0);
  const missingCurrent = current && !list.some((s) => s.id === current.id);

  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} required={required} disabled={services.isPending}>
      <option value="">{services.isPending ? "Loading services…" : "Choose a service"}</option>
      {missingCurrent && <option value={current.id}>{current.name} (no longer offered)</option>}
      {groups.map((g) => (
        <optgroup key={g.category} label={serviceCategoryLabel[g.category]}>
          {g.items.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

/**
 * Text value chosen from a lookup list, with an "Other…" option for free text.
 * Existing values that aren't in the list are shown as free text so nothing is lost.
 */
export function LookupTextSelect({
  listKey,
  id,
  value,
  onChange,
  placeholder = "Choose…",
  otherLabel = "Other…",
  allowEmpty = true,
}: {
  listKey: LookupListKey;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  otherLabel?: string;
  allowEmpty?: boolean;
}) {
  const lookup = useLookup(listKey);
  const labels = (lookup.data ?? []).map((v) => v.label);
  const fallbackId = useId();
  const inList = labels.includes(value);
  // Free text is active when the user picked "Other…" or the saved value isn't in the list.
  const [otherChosen, setOtherChosen] = useState(false);
  const showOther = otherChosen || (!!value && !inList && !lookup.isPending);
  const selectValue = showOther ? OTHER : value;

  return (
    <div className="space-y-2">
      <Select
        id={id ?? fallbackId}
        value={selectValue}
        disabled={lookup.isPending}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setOtherChosen(true);
            onChange(inList ? "" : value);
          } else {
            setOtherChosen(false);
            onChange(e.target.value);
          }
        }}
      >
        {(allowEmpty || !value) && <option value="">{lookup.isPending ? "Loading…" : placeholder}</option>}
        {labels.map((label) => (
          <option key={label} value={label}>
            {label}
          </option>
        ))}
        <option value={OTHER}>{otherLabel}</option>
      </Select>
      {showOther && (
        <Input aria-label="Other (describe)" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Describe…" autoFocus={otherChosen} />
      )}
    </div>
  );
}
