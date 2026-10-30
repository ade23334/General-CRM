import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, ShieldCheck } from "lucide-react";
import { PERMISSIONS, type PermissionCode } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, Spinner, Textarea } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "../settings/shared";

const AREA_LABELS: Record<string, string> = {
  users: "Users",
  roles: "Roles",
  branches: "Branches",
  data: "Data access",
  leads: "Leads",
  customers: "Customers",
  opportunities: "Opportunities",
  tasks: "Tasks",
  communications: "Communications",
  campaigns: "Campaigns",
  support: "Support",
  documents: "Documents",
  reports: "Reports",
  settings: "Settings",
  audit: "Audit",
  integrations: "Integrations",
};

/** Permission codes grouped by their area prefix ("leads.read" -> "leads"), in catalogue order. */
const permissionGroups = (() => {
  const groups = new Map<string, PermissionCode[]>();
  for (const code of Object.keys(PERMISSIONS) as PermissionCode[]) {
    const area = code.split(".")[0]!;
    groups.set(area, [...(groups.get(area) ?? []), code]);
  }
  return [...groups.entries()];
})();

interface RoleRow {
  id: string;
  name: string;
  code: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
}

function RoleModal({ role, onClose }: { role: RoleRow | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = role !== "new" ? role : null;
  const [form, setForm] = useState({
    name: editing?.name ?? "",
    code: editing?.code ?? "",
    description: editing?.description ?? "",
    permissions: (editing?.permissions ?? []) as PermissionCode[],
  });
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.users.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.users.roles.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.users.roles.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);
  const submit = () => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form));

  const togglePerm = (code: PermissionCode) =>
    setForm((f) => ({
      ...f,
      permissions: f.permissions.includes(code) ? f.permissions.filter((p) => p !== code) : [...f.permissions, code],
    }));
  const toggleGroup = (codes: PermissionCode[], on: boolean) =>
    setForm((f) => ({
      ...f,
      permissions: on ? [...new Set([...f.permissions, ...codes])] : f.permissions.filter((p) => !codes.includes(p)),
    }));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : "New role"}
      description={editing?.isSystem ? "System role: its name and code can't change, but its permissions can." : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save role" : "Create role"}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormErrorNotice message={err.message} />
          <Field label="Name" htmlFor="r-name" required error={err.fields.name}>
            <Input id="r-name" value={form.name} disabled={editing?.isSystem} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Code" htmlFor="r-code" required error={err.fields.code} hint="e.g. LOAN_OFFICER">
            <Input id="r-code" value={form.code} disabled={editing?.isSystem} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label="Description" htmlFor="r-desc" error={err.fields.description} className="sm:col-span-2">
            <Textarea id="r-desc" value={form.description} className="min-h-16" onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>

        <div>
          <p className="text-sm font-medium text-ink">
            Permissions <span className="font-normal text-ink-muted">({form.permissions.length} selected)</span>
          </p>
          {err.fields.permissions && <p className="text-xs text-danger">{err.fields.permissions}</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {permissionGroups.map(([area, codes]) => {
              const all = codes.every((c) => form.permissions.includes(c));
              return (
                <fieldset key={area} className="rounded-lg border border-line p-3">
                  <legend className="flex w-full items-center justify-between px-1 text-sm font-semibold text-ink">
                    {AREA_LABELS[area] ?? area}
                  </legend>
                  <button type="button" onClick={() => toggleGroup(codes, !all)} className="mb-2 text-xs font-medium text-link hover:text-navy">
                    {all ? "Clear all" : "Select all"}
                  </button>
                  <div className="space-y-2">
                    {codes.map((code) => (
                      <label key={code} className="flex items-start gap-2 text-sm text-ink">
                        <input type="checkbox" className="mt-0.5 accent-navy" checked={form.permissions.includes(code)} onChange={() => togglePerm(code)} />
                        <span>
                          {PERMISSIONS[code]}
                          <span className="block font-mono text-[11px] text-ink-muted">{code}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function RolesTab() {
  const trpc = useTRPC();
  const can = useCan();
  const roles = useQuery(trpc.users.roles.list.queryOptions());
  const [editing, setEditing] = useState<RoleRow | "new" | null>(null);
  const canManage = can("roles.manage");

  return (
    <>
      <div className="mb-4 flex justify-end">
        {canManage && (
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New role
          </Button>
        )}
      </div>
      {roles.isPending ? (
        <Spinner />
      ) : roles.isError ? (
        <ErrorNotice error={roles.error} />
      ) : roles.data.length === 0 ? (
        <Panel>
          <EmptyState icon={<ShieldCheck className="size-8" />} title="No roles yet" />
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {roles.data.map((r) => (
            <Panel key={r.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold text-ink">
                    {r.name}
                    {r.isSystem && <Lock className="size-3.5 text-ink-muted" aria-label="System role" />}
                  </p>
                  <p className="font-mono text-xs text-ink-muted">{r.code}</p>
                </div>
                <Badge tone="blue">
                  {r.userCount} user{r.userCount === 1 ? "" : "s"}
                </Badge>
              </div>
              {r.description && <p className="mt-3 text-sm text-ink-muted">{r.description}</p>}
              <p className="mt-3 text-sm text-ink">
                {r.permissions.length} of {Object.keys(PERMISSIONS).length} permissions
              </p>
              {canManage && (
                <div className="mt-4 border-t border-line pt-3">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(r)}>
                    Edit role
                  </Button>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      {editing !== null && <RoleModal role={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
