import { useState, type FormEvent } from "react";
import { NavLink, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ListChecks, Pencil, Plus } from "lucide-react";
import { LOOKUP_LIST_KEYS, LOOKUP_LISTS, type LookupListKey } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { FormErrorNotice, formError } from "./shared";

interface ValueRow {
  id: string;
  code: string;
  label: string;
  sortOrder: number;
  isActive: boolean;
}

function EditValueModal({ value, onClose }: { value: ValueRow; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ label: value.label, code: value.code });
  const update = useMutation(
    trpc.settings.lookups.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.settings.pathFilter());
        onClose();
      },
    }),
  );
  const err = formError(update.error);
  const submit = () => update.mutate({ id: value.id, ...form });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit "${value.label}"`}
      description="Renaming a value changes how it shows everywhere, including on records that already use it."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={update.isPending} onClick={submit}>
            Save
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
        <Field label="Label" htmlFor="lv-label" required error={err.fields.label}>
          <Input id="lv-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </Field>
        <Field label="Code" htmlFor="lv-code" required error={err.fields.code} hint="Used in reports and exports">
          <Input id="lv-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function ListEditor({ listKey }: { listKey: LookupListKey }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const values = useQuery(trpc.settings.lookups.list.queryOptions({ listKey }));
  const [label, setLabel] = useState("");
  const [editing, setEditing] = useState<ValueRow | null>(null);
  const invalidate = () => queryClient.invalidateQueries(trpc.settings.pathFilter());

  const create = useMutation(
    trpc.settings.lookups.create.mutationOptions({
      onSuccess: async () => {
        setLabel("");
        await invalidate();
      },
    }),
  );
  const setActive = useMutation(trpc.settings.lookups.setActive.mutationOptions({ onSuccess: invalidate }));
  const reorder = useMutation(trpc.settings.lookups.reorder.mutationOptions({ onSuccess: invalidate }));
  const busy = reorder.isPending;

  function add(e: FormEvent) {
    e.preventDefault();
    if (label.trim()) create.mutate({ listKey, label });
  }

  function move(index: number, delta: -1 | 1) {
    const ids = values.data?.map((v) => v.id) ?? [];
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate({ listKey, ids });
  }

  const info = LOOKUP_LISTS[listKey];
  const createErr = formError(create.error);

  return (
    <Panel className="overflow-hidden">
      <PanelHeader title={info.label} description={info.description} />
      <form onSubmit={add} className="flex flex-wrap items-start gap-2 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <label htmlFor="lv-new" className="sr-only">
            New value
          </label>
          <Input id="lv-new" value={label} placeholder="Add a value…" maxLength={80} onChange={(e) => setLabel(e.target.value)} />
          {(createErr.fields.label || createErr.message) && <p className="mt-1 text-xs text-danger">{createErr.fields.label ?? createErr.message}</p>}
        </div>
        <Button type="submit" loading={create.isPending} disabled={!label.trim()}>
          <Plus className="size-4" /> Add
        </Button>
      </form>

      {(setActive.error || reorder.error) && (
        <div className="px-5 pt-4">
          <ErrorNotice error={setActive.error ?? reorder.error} />
        </div>
      )}

      {values.isPending ? (
        <Spinner />
      ) : values.isError ? (
        <div className="p-5">
          <ErrorNotice error={values.error} />
        </div>
      ) : values.data.length === 0 ? (
        <EmptyState icon={<ListChecks className="size-8" />} title="This list is empty" description="Add the values officers should choose from." />
      ) : (
        <ul className="divide-y divide-line">
          {values.data.map((v, i) => (
            <li key={v.id} className={cn("flex flex-wrap items-center gap-3 px-5 py-2.5", !v.isActive && "bg-surface/50")}>
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0 || busy}
                  className="grid size-6 place-items-center rounded text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                  aria-label={`Move ${v.label} up`}
                >
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === values.data.length - 1 || busy}
                  className="grid size-6 place-items-center rounded text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                  aria-label={`Move ${v.label} down`}
                >
                  <ArrowDown className="size-3.5" />
                </button>
              </div>
              <div className="min-w-0 flex-1">
                <p className={cn("font-medium", v.isActive ? "text-ink" : "text-ink-muted")}>{v.label}</p>
                <p className="font-mono text-xs text-ink-muted">{v.code}</p>
              </div>
              {!v.isActive && <Badge>Inactive</Badge>}
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(v)} aria-label={`Edit ${v.label}`}>
                  <Pencil className="size-4" /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={setActive.isPending && setActive.variables?.id === v.id}
                  onClick={() => setActive.mutate({ id: v.id, isActive: !v.isActive })}
                >
                  {v.isActive ? "Deactivate" : "Activate"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-5 py-3 text-xs text-ink-muted">
        Inactive values stay on records that already use them but can't be picked any more. Use the arrows to set the order officers see.
      </p>
      {editing && <EditValueModal value={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

export default function ListsSection() {
  const trpc = useTRPC();
  const params = useParams();
  const listKey = (LOOKUP_LIST_KEYS as string[]).includes(params.listKey ?? "") ? (params.listKey as LookupListKey) : LOOKUP_LIST_KEYS[0]!;
  const counts = useQuery(trpc.settings.lookups.counts.queryOptions());

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[260px_minmax(0,1fr)]">
      <Panel className="overflow-hidden">
        <PanelHeader title="Dropdown lists" description="Choices officers pick from." />
        <ul className="divide-y divide-line">
          {LOOKUP_LIST_KEYS.map((key) => {
            const c = counts.data?.find((x) => x.listKey === key);
            return (
              <li key={key}>
                <NavLink
                  to={`/settings/lists/${key}`}
                  className={() =>
                    cn("block px-5 py-3 transition-colors", key === listKey ? "bg-brand-tint" : "hover:bg-surface")
                  }
                  aria-current={key === listKey ? "page" : undefined}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className={cn("text-sm font-medium", key === listKey ? "text-navy" : "text-ink")}>{LOOKUP_LISTS[key].label}</span>
                    {c && <span className="text-xs tabular-nums text-ink-muted">{c.active}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-muted">{LOOKUP_LISTS[key].description}</span>
                </NavLink>
              </li>
            );
          })}
        </ul>
      </Panel>
      <ListEditor key={listKey} listKey={listKey} />
    </div>
  );
}
