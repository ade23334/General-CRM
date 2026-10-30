import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BriefcaseBusiness, Plus } from "lucide-react";
import type { PermissionCode } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, Spinner, Textarea } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { ConfirmModal, FormErrorNotice, formError } from "../settings/shared";
import { PERMISSION_COUNT, PermissionChecklist } from "./permissionAreas";

interface TypeRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  userCount: number;
  permissions: string[];
}

function TypeModal({ type, onClose }: { type: TypeRow | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = type !== "new" ? type : null;
  const [form, setForm] = useState({
    name: editing?.name ?? "",
    code: editing?.code ?? "",
    description: editing?.description ?? "",
    sortOrder: editing?.sortOrder ?? 0,
    permissions: (editing?.permissions ?? []) as PermissionCode[],
  });
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.users.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.users.employeeTypes.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.users.employeeTypes.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);
  const submit = () => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : "New employee type"}
      description="Everyone with this employee type gets these permissions, on top of any groups they're in."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save employee type" : "Create employee type"}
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
          <Field label="Name" htmlFor="et-name" required error={err.fields.name}>
            <Input id="et-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Loan officer" />
          </Field>
          <Field label="Code" htmlFor="et-code" required error={err.fields.code} hint="e.g. LOAN_OFFICER">
            <Input id="et-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label="Description" htmlFor="et-desc" error={err.fields.description} className="sm:col-span-2">
            <Textarea id="et-desc" value={form.description} className="min-h-16" onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label="Display order" htmlFor="et-order" error={err.fields.sortOrder} hint="Lower numbers are listed first">
            <Input
              id="et-order"
              type="number"
              min={0}
              max={999}
              value={form.sortOrder}
              onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) || 0 })}
            />
          </Field>
        </div>
        <PermissionChecklist value={form.permissions} onChange={(permissions) => setForm((f) => ({ ...f, permissions }))} error={err.fields.permissions} />
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function EmployeeTypesTab() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const types = useQuery(trpc.users.employeeTypes.list.queryOptions());
  const [editing, setEditing] = useState<TypeRow | "new" | null>(null);
  const [toggling, setToggling] = useState<TypeRow | null>(null);
  const setActive = useMutation(
    trpc.users.employeeTypes.setActive.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.users.pathFilter());
        setToggling(null);
      },
    }),
  );
  const canManage = can("roles.manage");

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">Every user has one employee type. It sets their default permissions.</p>
        {canManage && (
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New employee type
          </Button>
        )}
      </div>
      {types.isPending ? (
        <Spinner />
      ) : types.isError ? (
        <ErrorNotice error={types.error} />
      ) : types.data.length === 0 ? (
        <Panel>
          <EmptyState icon={<BriefcaseBusiness className="size-8" />} title="No employee types yet" description="Create types such as Loan officer or Branch manager." />
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {types.data.map((t) => (
            <Panel key={t.id} className={t.isActive ? "flex flex-col p-5" : "flex flex-col p-5 opacity-70"}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{t.name}</p>
                  <p className="font-mono text-xs text-ink-muted">{t.code}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Badge tone="blue">
                    {t.userCount} user{t.userCount === 1 ? "" : "s"}
                  </Badge>
                  {!t.isActive && <Badge tone="neutral">Inactive</Badge>}
                </div>
              </div>
              {t.description && <p className="mt-3 text-sm text-ink-muted">{t.description}</p>}
              <p className="mt-3 text-sm text-ink">
                {t.permissions.length} of {PERMISSION_COUNT} permissions
              </p>
              {canManage && (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(t)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setToggling(t)}>
                    {t.isActive ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      {editing !== null && <TypeModal type={editing} onClose={() => setEditing(null)} />}
      <ConfirmModal
        open={toggling !== null}
        title={toggling?.isActive ? `Deactivate ${toggling?.name}?` : `Activate ${toggling?.name}?`}
        description={
          toggling?.isActive
            ? "It can no longer be given to users. Users who still have it must be moved to another type first."
            : "It can be given to users again."
        }
        confirmLabel={toggling?.isActive ? "Deactivate" : "Activate"}
        danger={toggling?.isActive}
        loading={setActive.isPending}
        error={formError(setActive.error).message}
        onConfirm={() => toggling && setActive.mutate({ id: toggling.id, isActive: !toggling.isActive })}
        onClose={() => {
          setToggling(null);
          setActive.reset();
        }}
      />
    </>
  );
}
