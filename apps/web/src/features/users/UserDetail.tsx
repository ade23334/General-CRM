import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, KeyRound, Pencil } from "lucide-react";
import { Badge, Button, DetailList, ErrorNotice, Modal, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDateTime, humanize } from "@/lib/format";
import { useCan, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { ConfirmModal, OneTimeSecret, StatusBadgeTone, formError } from "../settings/shared";
import { UserFormFields, type UserFormValues } from "./UserForm";
import UserPermissions from "./UserPermissions";

type StatusAction = { status: "ACTIVE" | "SUSPENDED" | "DISABLED"; label: string; description: string; danger: boolean };

const statusActions: Record<string, StatusAction[]> = {
  ACTIVE: [
    { status: "SUSPENDED", label: "Suspend", danger: true, description: "They will be signed out everywhere and can't sign in until reactivated." },
    { status: "DISABLED", label: "Disable", danger: true, description: "Use this when someone leaves. They are signed out everywhere and can't sign in." },
  ],
  SUSPENDED: [
    { status: "ACTIVE", label: "Reactivate", danger: false, description: "They will be able to sign in again with their current password." },
    { status: "DISABLED", label: "Disable", danger: true, description: "Use this when someone leaves." },
  ],
  DISABLED: [{ status: "ACTIVE", label: "Reactivate", danger: false, description: "They will be able to sign in again." }],
  INVITED: [{ status: "ACTIVE", label: "Activate", danger: false, description: "They will be able to sign in." }],
};

export default function UserDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const me = useMe();
  const user = useQuery(trpc.users.get.queryOptions({ id }));

  const [editing, setEditing] = useState<UserFormValues | null>(null);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);

  const invalidate = () => queryClient.invalidateQueries(trpc.users.pathFilter());
  const update = useMutation(
    trpc.users.update.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        setEditing(null);
      },
    }),
  );
  const setStatus = useMutation(
    trpc.users.setStatus.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        setStatusAction(null);
      },
    }),
  );
  const reset = useMutation(
    trpc.users.resetPassword.mutationOptions({
      onSuccess: (res) => {
        setConfirmReset(false);
        setTempPassword(res.temporaryPassword);
      },
    }),
  );
  const editErr = formError(update.error);

  const back = (
    <Link to=".." relative="path" className="inline-flex items-center gap-1.5 text-sm text-link hover:text-navy">
      <ArrowLeft className="size-4" /> All users
    </Link>
  );

  if (user.isPending) return <Spinner />;
  if (user.isError)
    return (
      <div className="space-y-4">
        {back}
        <ErrorNotice error={user.error} />
      </div>
    );

  const u = user.data;
  const name = `${u.firstName} ${u.lastName}`;
  const isSelf = me?.id === u.id;
  const canManage = can("users.manage");

  function startEdit() {
    setEditing({
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      phone: u.phone ?? "",
      branchId: u.branch?.id ?? "",
      departmentId: u.department?.id ?? "",
      employeeTypeId: u.employeeType?.id ?? "",
      branchIds: u.extraBranches.map((b) => b.id),
      roleIds: u.roles.map((r) => r.id),
    });
  }

  function saveEdit() {
    if (!editing) return;
    const { email: _email, ...rest } = editing;
    const managesPermissions = can("roles.manage");
    update.mutate({
      id: u.id,
      ...rest,
      employeeTypeId: managesPermissions ? rest.employeeTypeId : undefined,
      roleIds: managesPermissions ? rest.roleIds : undefined,
    });
  }

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-bold text-heading">{name}</h2>
            <Badge tone={StatusBadgeTone(u.status)}>{humanize(u.status)}</Badge>
            {isSelf && <Badge tone="blue">You</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-muted">{u.email}</p>
        </div>
        {canManage && !isSelf && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={startEdit}>
              <Pencil className="size-4" /> Edit
            </Button>
            <Button variant="secondary" onClick={() => setConfirmReset(true)}>
              <KeyRound className="size-4" /> Reset password
            </Button>
            {(statusActions[u.status] ?? []).map((a) => (
              <Button key={a.status} variant={a.danger ? "danger" : "primary"} onClick={() => setStatusAction(a)}>
                {a.label}
              </Button>
            ))}
          </div>
        )}
        {canManage && isSelf && (
          <Button variant="secondary" onClick={startEdit}>
            <Pencil className="size-4" /> Edit
          </Button>
        )}
      </div>

      <Panel>
        <PanelHeader title="Profile" />
        <div className="p-5">
          <DetailList
            items={[
              { label: "Phone", value: u.phone },
              { label: "Home branch", value: u.branch?.name },
              { label: "Department", value: u.department?.name },
              {
                label: "Employee type",
                value: u.employeeType ? (
                  <span className="flex flex-wrap items-center gap-1">
                    <Badge tone="blue">{u.employeeType.name}</Badge>
                    {!u.employeeType.isActive && <Badge tone="neutral">Inactive type</Badge>}
                  </span>
                ) : (
                  <span className="text-danger">Not set</span>
                ),
              },
              { label: "Additional branches", value: u.extraBranches.length ? u.extraBranches.map((b) => b.name).join(", ") : null },
              {
                label: "Groups",
                value: u.roles.length ? (
                  <span className="flex flex-wrap gap-1">
                    {u.roles.map((r) => (
                      <Badge key={r.id} tone="blue">
                        {r.name}
                      </Badge>
                    ))}
                  </span>
                ) : null,
              },
              { label: "Two-factor sign-in", value: u.mfaEnabled ? "On" : "Off" },
              { label: "Last sign-in", value: u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never" },
              { label: "Password last set", value: formatDateTime(u.passwordChangedAt) },
              { label: "Created", value: formatDateTime(u.createdAt) },
            ]}
          />
        </div>
      </Panel>

      <UserPermissions userId={u.id} name={name} isSelf={isSelf} />

      <Modal
        open={editing !== null}
        onClose={() => {
          setEditing(null);
          update.reset();
        }}
        size="lg"
        title={`Edit ${name}`}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(null);
                update.reset();
              }}
            >
              Cancel
            </Button>
            <Button loading={update.isPending} onClick={saveEdit}>
              Save changes
            </Button>
          </>
        }
      >
        {editing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit();
            }}
          >
            <UserFormFields value={editing} onChange={setEditing} mode="edit" errors={editErr.fields} message={editErr.message} />
            <button type="submit" className="hidden" />
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={statusAction !== null}
        title={`${statusAction?.label} ${name}?`}
        description={statusAction?.description}
        confirmLabel={statusAction?.label ?? ""}
        danger={statusAction?.danger}
        loading={setStatus.isPending}
        error={formError(setStatus.error).message}
        onConfirm={() => statusAction && setStatus.mutate({ id: u.id, status: statusAction.status })}
        onClose={() => {
          setStatusAction(null);
          setStatus.reset();
        }}
      />

      <ConfirmModal
        open={confirmReset}
        title={`Reset ${name}'s password?`}
        description="A new temporary password is generated and they are signed out everywhere. Their current password stops working."
        confirmLabel="Reset password"
        danger
        loading={reset.isPending}
        error={formError(reset.error).message}
        onConfirm={() => reset.mutate({ id: u.id })}
        onClose={() => {
          setConfirmReset(false);
          reset.reset();
        }}
      />

      <Modal
        open={tempPassword !== null}
        onClose={() => setTempPassword(null)}
        title="Password reset"
        footer={<Button onClick={() => setTempPassword(null)}>Done</Button>}
      >
        {tempPassword && <OneTimeSecret label={`Temporary password for ${name}`} value={tempPassword} />}
      </Modal>
    </div>
  );
}
