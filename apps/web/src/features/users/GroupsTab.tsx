import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, ShieldCheck } from "lucide-react";
import type { PermissionCode } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, Spinner, Textarea } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "../settings/shared";
import { PERMISSION_COUNT, PermissionChecklist } from "./permissionAreas";

interface RoleRow {
  id: string;
  name: string;
  code: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
}

function GroupModal({ role, onClose }: { role: RoleRow | "new"; onClose: () => void }) {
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

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : "New group"}
      description={editing?.isSystem ? "System group: its name and code can't change, but its permissions can." : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save group" : "Create group"}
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
          <Field label="Code" htmlFor="r-code" required error={err.fields.code} hint="e.g. FIELD_TEAM_EAST">
            <Input id="r-code" value={form.code} disabled={editing?.isSystem} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label="Description" htmlFor="r-desc" error={err.fields.description} className="sm:col-span-2">
            <Textarea id="r-desc" value={form.description} className="min-h-16" onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>

        <PermissionChecklist
          value={form.permissions}
          onChange={(permissions) => setForm((f) => ({ ...f, permissions }))}
          error={err.fields.permissions}
        />
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function GroupsTab() {
  const trpc = useTRPC();
  const can = useCan();
  const roles = useQuery(trpc.users.roles.list.queryOptions());
  const [editing, setEditing] = useState<RoleRow | "new" | null>(null);
  const canManage = can("roles.manage");

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">Groups bundle permissions; a user can be in several. Everyone also gets their employee type's permissions.</p>
        {canManage && (
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New group
          </Button>
        )}
      </div>
      {roles.isPending ? (
        <Spinner />
      ) : roles.isError ? (
        <ErrorNotice error={roles.error} />
      ) : roles.data.length === 0 ? (
        <Panel>
          <EmptyState icon={<ShieldCheck className="size-8" />} title="No groups yet" />
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {roles.data.map((r) => (
            <Panel key={r.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold text-ink">
                    {r.name}
                    {r.isSystem && <Lock className="size-3.5 text-ink-muted" aria-label="System group" />}
                  </p>
                  <p className="font-mono text-xs text-ink-muted">{r.code}</p>
                </div>
                <Badge tone="blue">
                  {r.userCount} user{r.userCount === 1 ? "" : "s"}
                </Badge>
              </div>
              {r.description && <p className="mt-3 text-sm text-ink-muted">{r.description}</p>}
              <p className="mt-3 text-sm text-ink">
                {r.permissions.length} of {PERMISSION_COUNT} permissions
              </p>
              {canManage && (
                <div className="mt-4 border-t border-line pt-3">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(r)}>
                    Edit group
                  </Button>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      {editing !== null && <GroupModal role={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
