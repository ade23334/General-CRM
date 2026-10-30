import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Network, Pencil, Plus } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Modal,
  PageHeader,
  Panel,
  PanelHeader,
  Select,
  Spinner,
  Table,
  Textarea,
} from "@/components/ui";
import { humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { ConfirmModal, FormErrorNotice, StatusBadgeTone, formError } from "../settings/shared";

interface BranchRow {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  timezone: string | null;
  status: string;
}

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: string;
  branchId: string | null;
}

function BranchModal({ branch, onClose }: { branch: BranchRow | null | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = branch && branch !== "new" ? branch : null;
  const [form, setForm] = useState({
    code: editing?.code ?? "",
    name: editing?.name ?? "",
    phone: editing?.phone ?? "",
    email: editing?.email ?? "",
    address: editing?.address ?? "",
    timezone: editing?.timezone ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.branches.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.branches.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.branches.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);

  return (
    <Modal
      open={branch !== null}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "New branch"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form))}
          >
            {editing ? "Save changes" : "Create branch"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (editing) update.mutate({ id: editing.id, ...form });
          else create.mutate(form);
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Code" htmlFor="b-code" required error={err.fields.code} hint="Short unique code, e.g. LSK-01" className="sm:col-span-1">
          <Input id="b-code" value={form.code} onChange={set("code")} maxLength={20} />
        </Field>
        <Field label="Name" htmlFor="b-name" required error={err.fields.name}>
          <Input id="b-name" value={form.name} onChange={set("name")} />
        </Field>
        <Field label="Phone" htmlFor="b-phone" error={err.fields.phone}>
          <Input id="b-phone" type="tel" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field label="Email" htmlFor="b-email" error={err.fields.email}>
          <Input id="b-email" type="email" value={form.email} onChange={set("email")} />
        </Field>
        <Field label="Address" htmlFor="b-address" error={err.fields.address} className="sm:col-span-2">
          <Textarea id="b-address" value={form.address} onChange={set("address")} className="min-h-16" />
        </Field>
        <Field label="Timezone" htmlFor="b-tz" error={err.fields.timezone} hint="Leave blank to use the institution's timezone">
          <Input id="b-tz" value={form.timezone} onChange={set("timezone")} placeholder="Africa/Lusaka" />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function DepartmentModal({
  department,
  branches,
  onClose,
}: {
  department: DepartmentRow | null | "new";
  branches: { id: string; name: string }[];
  onClose: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = department && department !== "new" ? department : null;
  const [form, setForm] = useState({
    code: editing?.code ?? "",
    name: editing?.name ?? "",
    description: editing?.description ?? "",
    branchId: editing?.branchId ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.branches.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.branches.departments.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.branches.departments.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);
  const submit = () => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form));

  return (
    <Modal
      open={department !== null}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "New department"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save changes" : "Create department"}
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
        <Field label="Code" htmlFor="d-code" required error={err.fields.code}>
          <Input id="d-code" value={form.code} onChange={set("code")} maxLength={20} />
        </Field>
        <Field label="Name" htmlFor="d-name" required error={err.fields.name}>
          <Input id="d-name" value={form.name} onChange={set("name")} />
        </Field>
        <Field label="Branch" htmlFor="d-branch" error={err.fields.branchId} hint="Leave as all branches for institution-wide departments" className="sm:col-span-2">
          <Select id="d-branch" value={form.branchId} onChange={set("branchId")}>
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description" htmlFor="d-desc" error={err.fields.description} className="sm:col-span-2">
          <Textarea id="d-desc" value={form.description} onChange={set("description")} className="min-h-16" />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function BranchesModule() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const branches = useQuery(trpc.branches.list.queryOptions());
  const [branchFilter, setBranchFilter] = useState("");
  const departments = useQuery(trpc.branches.departments.list.queryOptions(branchFilter ? { branchId: branchFilter } : {}));

  const [editBranch, setEditBranch] = useState<BranchRow | "new" | null>(null);
  const [editDept, setEditDept] = useState<DepartmentRow | "new" | null>(null);
  const [toggle, setToggle] = useState<{ kind: "branch" | "department"; id: string; name: string; active: boolean } | null>(null);

  const onDone = async () => {
    await queryClient.invalidateQueries(trpc.branches.pathFilter());
    setToggle(null);
  };
  const branchStatus = useMutation(trpc.branches.setStatus.mutationOptions({ onSuccess: onDone }));
  const deptStatus = useMutation(trpc.branches.departments.setStatus.mutationOptions({ onSuccess: onDone }));
  const statusMutation = toggle?.kind === "department" ? deptStatus : branchStatus;

  const branchOptions = branches.data?.map((b) => ({ id: b.id, name: b.name })) ?? [];
  const branchName = (id: string | null) => (id ? (branches.data?.find((b) => b.id === id)?.name ?? "—") : "All branches");

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Branches"
        description="Branches, departments and who works where."
        actions={
          <Button onClick={() => setEditBranch("new")}>
            <Plus className="size-4" /> New branch
          </Button>
        }
      />

      <Panel className="mb-6 overflow-hidden">
        <PanelHeader title="Branches" description={branches.data ? `${branches.data.length} branches` : undefined} />
        {branches.isPending ? (
          <Spinner />
        ) : branches.isError ? (
          <div className="p-5">
            <ErrorNotice error={branches.error} />
          </div>
        ) : branches.data.length === 0 ? (
          <EmptyState icon={<Building2 className="size-8" />} title="No branches yet" action={<Button onClick={() => setEditBranch("new")}>New branch</Button>} />
        ) : (
          <Table head={["Branch", "Contact", "Users", "Departments", "Status", ""]}>
            {branches.data.map((b) => (
              <tr key={b.id} className="hover:bg-surface/60">
                <td>
                  <p className="font-medium text-ink">{b.name}</p>
                  <p className="text-xs text-ink-muted">{b.code}</p>
                </td>
                <td className="text-ink-muted">
                  <p>{b.phone ?? "—"}</p>
                  {b.email && <p className="text-xs">{b.email}</p>}
                </td>
                <td className="tabular-nums">{b.userCount}</td>
                <td className="tabular-nums">{b.departmentCount}</td>
                <td>
                  <Badge tone={StatusBadgeTone(b.status)}>{humanize(b.status)}</Badge>
                </td>
                <td className="text-right whitespace-nowrap">
                  <Button variant="ghost" size="sm" onClick={() => setEditBranch(b)} aria-label={`Edit ${b.name}`}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setToggle({ kind: "branch", id: b.id, name: b.name, active: b.status === "ACTIVE" })}
                  >
                    {b.status === "ACTIVE" ? "Deactivate" : "Activate"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel className="overflow-hidden">
        <PanelHeader
          title="Departments"
          actions={
            <>
              <Select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className="w-48" aria-label="Filter by branch">
                <option value="">All branches</option>
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" onClick={() => setEditDept("new")}>
                <Plus className="size-4" /> New department
              </Button>
            </>
          }
        />
        {departments.isPending ? (
          <Spinner />
        ) : departments.isError ? (
          <div className="p-5">
            <ErrorNotice error={departments.error} />
          </div>
        ) : departments.data.length === 0 ? (
          <EmptyState icon={<Network className="size-8" />} title="No departments" description="Departments group staff, e.g. Credit, Customer service." />
        ) : (
          <Table head={["Department", "Branch", "Users", "Status", ""]} minWidth={640}>
            {departments.data.map((d) => (
              <tr key={d.id} className="hover:bg-surface/60">
                <td>
                  <p className="font-medium text-ink">{d.name}</p>
                  <p className="text-xs text-ink-muted">{d.code}</p>
                </td>
                <td className="text-ink-muted">{d.branch?.name ?? branchName(d.branchId)}</td>
                <td className="tabular-nums">{d._count.users}</td>
                <td>
                  <Badge tone={StatusBadgeTone(d.status)}>{humanize(d.status)}</Badge>
                </td>
                <td className="text-right whitespace-nowrap">
                  <Button variant="ghost" size="sm" onClick={() => setEditDept(d)} aria-label={`Edit ${d.name}`}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setToggle({ kind: "department", id: d.id, name: d.name, active: d.status === "ACTIVE" })}
                  >
                    {d.status === "ACTIVE" ? "Deactivate" : "Activate"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      {editBranch !== null && <BranchModal branch={editBranch} onClose={() => setEditBranch(null)} />}
      {editDept !== null && <DepartmentModal department={editDept} branches={branchOptions} onClose={() => setEditDept(null)} />}

      <ConfirmModal
        open={toggle !== null}
        title={toggle?.active ? `Deactivate ${toggle?.name}?` : `Activate ${toggle?.name}?`}
        description={
          toggle?.active
            ? `It will no longer be offered when assigning ${toggle.kind === "branch" ? "staff and records" : "staff"}. Existing records keep it.`
            : "It will be available again for new assignments."
        }
        confirmLabel={toggle?.active ? "Deactivate" : "Activate"}
        danger={toggle?.active}
        loading={statusMutation.isPending}
        error={formError(statusMutation.error).message}
        onConfirm={() => toggle && statusMutation.mutate({ id: toggle.id, status: toggle.active ? "INACTIVE" : "ACTIVE" })}
        onClose={() => {
          setToggle(null);
          branchStatus.reset();
          deptStatus.reset();
        }}
      />
    </div>
  );
}
