import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Trash2, X } from "lucide-react";
import { PERMISSIONS, type PermissionCode } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ConfirmModal, FormErrorNotice, formError } from "../settings/shared";
import { areaLabel, permissionGroups } from "./permissionAreas";
import { PermissionSourceChips } from "./PermissionSources";

function AddExceptionModal({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ code: "" as PermissionCode | "", effect: "GRANT" as "GRANT" | "DENY", reason: "", expiresAt: "" });
  const set = useMutation(
    trpc.users.overrides.set.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.users.pathFilter());
        onClose();
      },
    }),
  );
  const err = formError(set.error);
  const today = new Date().toISOString().slice(0, 10);

  function submit() {
    if (!form.code) return;
    set.mutate({
      userId,
      code: form.code,
      effect: form.effect,
      reason: form.reason,
      // End of the chosen day, local time.
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`) : null,
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Add an exception for ${name}`}
      description="Exceptions apply to this person only, on top of their employee type and groups."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={set.isPending} disabled={!form.code} onClick={submit} variant={form.effect === "DENY" ? "danger" : "primary"}>
            {form.effect === "DENY" ? "Deny permission" : "Grant permission"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Permission" htmlFor="ov-code" required error={err.fields.code}>
          <Select id="ov-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value as PermissionCode })}>
            <option value="">Choose a permission</option>
            {permissionGroups.map(([area, codes]) => (
              <optgroup key={area} label={areaLabel(area)}>
                {codes.map((c) => (
                  <option key={c} value={c}>
                    {PERMISSIONS[c]} ({c})
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <fieldset>
          <legend className="text-sm font-medium text-ink">Effect</legend>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
            {(
              [
                ["GRANT", "Grant", "Give this permission even if their type and groups don't."],
                ["DENY", "Deny", "Take it away even if their type or a group gives it. Deny overrides everything."],
              ] as const
            ).map(([value, label, help]) => (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                  form.effect === value ? (value === "DENY" ? "border-danger bg-red-50" : "border-link bg-brand-tint") : "border-line",
                )}
              >
                <input
                  type="radio"
                  name="effect"
                  className="mt-0.5 accent-navy"
                  checked={form.effect === value}
                  onChange={() => setForm({ ...form, effect: value })}
                />
                <span>
                  <span className="font-medium text-ink">{label}</span>
                  <span className="block text-xs text-ink-muted">{help}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Reason" htmlFor="ov-reason" required error={err.fields.reason} hint="Recorded in the audit log, e.g. “Covering for the branch manager during leave”.">
          <Textarea id="ov-reason" value={form.reason} className="min-h-16" onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </Field>
        <Field label="Expires on" htmlFor="ov-exp" error={err.fields.expiresAt} hint="Optional. Leave blank for no end date.">
          <Input id="ov-exp" type="date" min={today} value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function UserPermissions({ userId, name, isSelf }: { userId: string; name: string; isSelf: boolean }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const effective = useQuery(trpc.users.effectivePermissions.queryOptions({ userId }));
  const overrides = useQuery(trpc.users.overrides.list.queryOptions({ userId }));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; description: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const remove = useMutation(
    trpc.users.overrides.remove.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.users.pathFilter());
        setRemoving(null);
      },
    }),
  );
  const canEdit = can("roles.manage") && !isSelf;

  const rows = effective.data ?? [];
  const grantedCount = rows.filter((r) => r.granted).length;
  const visible = showAll ? rows : rows.filter((r) => r.granted || r.sources.length);
  const byArea = new Map<string, typeof rows>();
  for (const r of visible) byArea.set(r.area, [...(byArea.get(r.area) ?? []), r]);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
      <Panel>
        <PanelHeader
          title="Effective permissions"
          description={effective.data ? `${grantedCount} of ${rows.length} permissions, and why.` : undefined}
          actions={
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Hide ones they don't have" : "Show all permissions"}
            </Button>
          }
        />
        {effective.isPending ? (
          <Spinner />
        ) : effective.isError ? (
          <ErrorNotice error={effective.error} className="m-5" />
        ) : visible.length === 0 ? (
          <EmptyState title="No permissions" description="Give them an employee type or add them to a group." />
        ) : (
          <div className="divide-y divide-line">
            {[...byArea.entries()].map(([area, perms]) => (
              <section key={area} className="px-5 py-3">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{areaLabel(area)}</h3>
                <ul className="space-y-2">
                  {perms.map((p) => (
                    <li key={p.code} className="flex flex-wrap items-start justify-between gap-2">
                      <span className="flex min-w-0 items-start gap-2 text-sm">
                        {p.granted ? (
                          <Check className="mt-0.5 size-4 shrink-0 text-positive" aria-label="Has permission" />
                        ) : (
                          <X className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Doesn't have permission" />
                        )}
                        <span className={cn(!p.granted && "text-ink-muted")}>
                          {p.description}
                          <span className="block font-mono text-[11px] text-ink-muted">{p.code}</span>
                        </span>
                      </span>
                      <PermissionSourceChips sources={p.sources} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>

      <Panel className="self-start">
        <PanelHeader
          title="Individual exceptions"
          description="Permissions granted or denied to this person only."
          actions={
            canEdit && (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus className="size-4" /> Add exception
              </Button>
            )
          }
        />
        {isSelf && can("roles.manage") && (
          <p className="border-b border-line bg-surface px-5 py-2.5 text-xs text-ink-muted">
            You can't change your own exceptions. Ask another administrator.
          </p>
        )}
        {overrides.isPending ? (
          <Spinner />
        ) : overrides.isError ? (
          <ErrorNotice error={overrides.error} className="m-5" />
        ) : overrides.data.length === 0 ? (
          <EmptyState title="No exceptions" description="This person's permissions come only from their employee type and groups." />
        ) : (
          <ul className="divide-y divide-line">
            {overrides.data.map((o) => (
              <li key={o.id} className={cn("px-5 py-3", o.expired && "opacity-60")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={o.effect === "DENY" ? "red" : "green"}>{o.effect === "DENY" ? "Denied" : "Granted"}</Badge>
                      {o.expired && <Badge tone="neutral">Expired</Badge>}
                      <span className="text-sm font-medium text-ink">{o.description}</span>
                    </div>
                    <p className="mt-1 text-sm text-ink">{o.reason}</p>
                    <p className="mt-1 text-xs text-ink-muted">
                      {o.expiresAt ? `${o.expired ? "Expired" : "Until"} ${formatDate(o.expiresAt)} · ` : "No end date · "}
                      set by {o.grantedBy}, {formatDateTime(o.createdAt)}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      onClick={() => setRemoving({ id: o.id, description: o.description })}
                      className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-danger"
                      aria-label={`Remove exception for ${o.description}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {adding && <AddExceptionModal userId={userId} name={name} onClose={() => setAdding(false)} />}
      <ConfirmModal
        open={removing !== null}
        title="Remove this exception?"
        description={`${name} goes back to whatever their employee type and groups give them for “${removing?.description}”.`}
        confirmLabel="Remove exception"
        danger
        loading={remove.isPending}
        error={formError(remove.error).message}
        onConfirm={() => removing && remove.mutate({ id: removing.id })}
        onClose={() => {
          setRemoving(null);
          remove.reset();
        }}
      />
    </div>
  );
}
