import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Package, Pencil, Plus } from "lucide-react";
import { SERVICE_CATEGORIES, type ServiceCategory } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select, Spinner, Table, Textarea, type BadgeTone } from "@/components/ui";
import { formatMoney, humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { FormErrorNotice, formError } from "./shared";

export interface ServiceRow {
  id: string;
  category: ServiceCategory;
  code: string;
  name: string;
  description: string | null;
  currency: string | null;
  minAmount: string | null;
  maxAmount: string | null;
  minTermMonths: number | null;
  maxTermMonths: number | null;
  sortOrder: number;
  isActive: boolean;
  leadCount?: number;
  opportunityCount?: number;
  fieldCount?: number;
  requirementCount?: number;
}

export const CATEGORY_TONE: Record<ServiceCategory, BadgeTone> = { LOAN: "blue", SAVINGS: "green", INSURANCE: "amber", OTHER: "neutral" };

/** "K 5,000 – K 250,000 · 3–24 months" */
export function serviceLimits(s: Pick<ServiceRow, "currency" | "minAmount" | "maxAmount" | "minTermMonths" | "maxTermMonths">) {
  const cur = s.currency ?? "ZMW";
  const amount =
    s.minAmount && s.maxAmount
      ? `${formatMoney(s.minAmount, cur)} – ${formatMoney(s.maxAmount, cur)}`
      : s.minAmount
        ? `From ${formatMoney(s.minAmount, cur)}`
        : s.maxAmount
          ? `Up to ${formatMoney(s.maxAmount, cur)}`
          : null;
  const months = (n: number) => `${n} month${n === 1 ? "" : "s"}`;
  const term =
    s.minTermMonths && s.maxTermMonths
      ? `${s.minTermMonths}–${months(s.maxTermMonths)}`
      : s.minTermMonths
        ? `From ${months(s.minTermMonths)}`
        : s.maxTermMonths
          ? `Up to ${months(s.maxTermMonths)}`
          : null;
  return [amount, term].filter(Boolean).join(" · ") || "No limits";
}

const toNumber = (v: string) => (v.trim() === "" ? null : Number(v));

export function ServiceModal({ service, onClose }: { service: ServiceRow | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = service !== "new" ? service : null;
  const [form, setForm] = useState({
    category: (editing?.category ?? "LOAN") as ServiceCategory,
    code: editing?.code ?? "",
    name: editing?.name ?? "",
    description: editing?.description ?? "",
    currency: editing?.currency ?? "",
    minAmount: editing?.minAmount ?? "",
    maxAmount: editing?.maxAmount ?? "",
    minTermMonths: editing?.minTermMonths?.toString() ?? "",
    maxTermMonths: editing?.maxTermMonths?.toString() ?? "",
    sortOrder: editing?.sortOrder?.toString() ?? "0",
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.settings.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.settings.services.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.settings.services.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);

  function submit() {
    const payload = {
      category: form.category,
      code: form.code,
      name: form.name,
      description: form.description,
      currency: form.currency,
      minAmount: form.minAmount.trim(),
      maxAmount: form.maxAmount.trim(),
      minTermMonths: toNumber(form.minTermMonths),
      maxTermMonths: toNumber(form.maxTermMonths),
      sortOrder: toNumber(form.sortOrder) ?? 0,
    };
    if (editing) update.mutate({ id: editing.id, ...payload });
    else create.mutate(payload);
  }

  const isLoan = form.category === "LOAN";

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "New service"}
      description="Services appear in the lead journey and on opportunities. Limits are checked during the needs assessment."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save" : "Create service"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Name" htmlFor="sv-name" required error={err.fields.name} className="sm:col-span-2">
          <Input id="sv-name" value={form.name} placeholder="e.g. SME working capital loan" onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Category" htmlFor="sv-cat" required error={err.fields.category}>
          <Select id="sv-cat" value={form.category} onChange={(e) => set({ category: e.target.value as ServiceCategory })}>
            {SERVICE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Code" htmlFor="sv-code" required error={err.fields.code} hint="Short unique code, e.g. SME_WC">
          <Input id="sv-code" value={form.code} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field label="Description" htmlFor="sv-desc" error={err.fields.description} className="sm:col-span-2">
          <Textarea id="sv-desc" className="min-h-16" value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>

        <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:col-span-2 sm:grid-cols-3">
          <legend className="px-1 text-sm font-medium text-ink">Amount limits</legend>
          <Field label="Currency" htmlFor="sv-cur" error={err.fields.currency} hint="Blank = institution currency">
            <Input id="sv-cur" value={form.currency} maxLength={3} placeholder="ZMW" onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Minimum" htmlFor="sv-min" error={err.fields.minAmount}>
            <Input id="sv-min" inputMode="decimal" value={form.minAmount} placeholder="No minimum" onChange={(e) => set({ minAmount: e.target.value })} />
          </Field>
          <Field label="Maximum" htmlFor="sv-max" error={err.fields.maxAmount}>
            <Input id="sv-max" inputMode="decimal" value={form.maxAmount} placeholder="No maximum" onChange={(e) => set({ maxAmount: e.target.value })} />
          </Field>
        </fieldset>

        <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:col-span-2 sm:grid-cols-3">
          <legend className="px-1 text-sm font-medium text-ink">Term (months){!isLoan && <span className="font-normal text-ink-muted"> · optional</span>}</legend>
          <Field label="Minimum" htmlFor="sv-tmin" error={err.fields.minTermMonths}>
            <Input id="sv-tmin" type="number" min={1} max={480} value={form.minTermMonths} onChange={(e) => set({ minTermMonths: e.target.value })} />
          </Field>
          <Field label="Maximum" htmlFor="sv-tmax" error={err.fields.maxTermMonths}>
            <Input id="sv-tmax" type="number" min={1} max={480} value={form.maxTermMonths} onChange={(e) => set({ maxTermMonths: e.target.value })} />
          </Field>
          <Field label="Display order" htmlFor="sv-sort" error={err.fields.sortOrder} hint="Lower shows first">
            <Input id="sv-sort" type="number" min={0} value={form.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          </Field>
        </fieldset>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function ServicesSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const services = useQuery(trpc.settings.services.list.queryOptions());
  const [category, setCategory] = useState<ServiceCategory | "ALL">("ALL");
  const [editing, setEditing] = useState<ServiceRow | "new" | null>(null);
  const setActive = useMutation(
    trpc.settings.services.setActive.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.settings.pathFilter()),
    }),
  );

  const rows = services.data?.filter((s) => category === "ALL" || s.category === category) ?? [];
  const count = (c: ServiceCategory | "ALL") => services.data?.filter((s) => c === "ALL" || s.category === c).length ?? 0;

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Services"
        description="The products officers offer: loans, savings and insurance. Deactivate a service to stop offering it; existing leads and opportunities keep it."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New service
          </Button>
        }
      />
      <div className="flex flex-wrap gap-2 border-b border-line px-5 py-3" role="tablist" aria-label="Filter by category">
        {(["ALL", ...SERVICE_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            role="tab"
            aria-selected={category === c}
            onClick={() => setCategory(c)}
            className={cn(
              "rounded-full px-3 py-1 text-sm transition-colors",
              category === c ? "bg-navy text-white" : "bg-surface text-ink-muted hover:text-ink",
            )}
          >
            {c === "ALL" ? "All" : humanize(c)} <span className="opacity-70">{count(c)}</span>
          </button>
        ))}
      </div>
      {setActive.error && (
        <div className="px-5 pt-4">
          <ErrorNotice error={setActive.error} />
        </div>
      )}
      {services.isPending ? (
        <Spinner />
      ) : services.isError ? (
        <div className="p-5">
          <ErrorNotice error={services.error} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Package className="size-8" />}
          title={category === "ALL" ? "No services yet" : `No ${humanize(category).toLowerCase()} services`}
          description="Add the products your officers offer so they appear in the lead journey."
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" /> New service
            </Button>
          }
        />
      ) : (
        <Table head={["Service", "Category", "Limits", "Lead form", "Used by", "Status", ""]} minWidth={940}>
          {rows.map((s) => (
            <tr key={s.id} className={cn("hover:bg-surface/60", !s.isActive && "text-ink-muted")}>
              <td className="max-w-xs">
                <Link to={s.id} className={cn("font-medium hover:underline", s.isActive ? "text-link" : "text-ink-muted")}>
                  {s.name}
                </Link>
                <p className="font-mono text-xs text-ink-muted">{s.code}</p>
                {s.description && <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{s.description}</p>}
              </td>
              <td>
                <Badge tone={CATEGORY_TONE[s.category]}>{humanize(s.category)}</Badge>
              </td>
              <td className="text-sm">{serviceLimits(s)}</td>
              <td className="whitespace-nowrap text-sm">
                <Link to={s.id} className="text-link hover:underline">
                  {s.fieldCount} field{s.fieldCount === 1 ? "" : "s"} · {s.requirementCount} requirement{s.requirementCount === 1 ? "" : "s"}
                </Link>
              </td>
              <td className="whitespace-nowrap text-sm text-ink-muted">
                {s.leadCount} lead{s.leadCount === 1 ? "" : "s"} · {s.opportunityCount} opp.
              </td>
              <td>{s.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <Button variant="ghost" size="sm" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                  <Pencil className="size-4" /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={setActive.isPending && setActive.variables?.id === s.id}
                  onClick={() => setActive.mutate({ id: s.id, isActive: !s.isActive })}
                >
                  {s.isActive ? "Deactivate" : "Activate"}
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {editing !== null && <ServiceModal service={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}
