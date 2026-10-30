import { useQuery } from "@tanstack/react-query";
import { Field, Input, Select } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice } from "../settings/shared";

export interface UserFormValues {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  branchId: string;
  departmentId: string;
  employeeTypeId: string;
  branchIds: string[];
  roleIds: string[];
}

export const emptyUserForm: UserFormValues = {
  email: "",
  firstName: "",
  lastName: "",
  phone: "",
  branchId: "",
  departmentId: "",
  employeeTypeId: "",
  branchIds: [],
  roleIds: [],
};

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Fields shared by the create and edit forms. Email is only editable on create. */
export function UserFormFields({
  value,
  onChange,
  mode,
  errors,
  message,
}: {
  value: UserFormValues;
  onChange: (v: UserFormValues) => void;
  mode: "create" | "edit";
  errors: Record<string, string | undefined>;
  message?: string;
}) {
  const trpc = useTRPC();
  const can = useCan();
  const branches = useQuery(trpc.branches.options.queryOptions());
  const departments = useQuery({ ...trpc.branches.departments.list.queryOptions({}), enabled: can("branches.manage") });
  const roles = useQuery(trpc.users.roles.list.queryOptions());
  const types = useQuery(trpc.users.employeeTypes.list.queryOptions());
  const set = (k: keyof UserFormValues) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const canAssignRoles = can("roles.manage");

  const deptOptions = (departments.data ?? []).filter(
    (d) => d.status === "ACTIVE" && (!d.branchId || !value.branchId || d.branchId === value.branchId),
  );
  const extraBranches = (branches.data ?? []).filter((b) => b.id !== value.branchId);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormErrorNotice message={message} />
      <Field label="First name" htmlFor="u-first" required error={errors.firstName}>
        <Input id="u-first" value={value.firstName} onChange={set("firstName")} autoComplete="off" />
      </Field>
      <Field label="Last name" htmlFor="u-last" required error={errors.lastName}>
        <Input id="u-last" value={value.lastName} onChange={set("lastName")} autoComplete="off" />
      </Field>
      {mode === "create" && (
        <Field label="Email" htmlFor="u-email" required error={errors.email} hint="Used to sign in" className="sm:col-span-2">
          <Input id="u-email" type="email" value={value.email} onChange={set("email")} autoComplete="off" />
        </Field>
      )}
      <Field
        label="Employee type"
        htmlFor="u-type"
        required
        error={errors.employeeTypeId}
        hint={mode === "edit" && !canAssignRoles ? "Only users who can manage permissions may change this." : "Sets their default permissions."}
        className="sm:col-span-2"
      >
        <Select id="u-type" value={value.employeeTypeId} disabled={mode === "edit" && !canAssignRoles} onChange={set("employeeTypeId")}>
          <option value="">Choose an employee type</option>
          {types.data
            ?.filter((t) => t.isActive || t.id === value.employeeTypeId)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.isActive ? "" : " (inactive)"}
              </option>
            ))}
        </Select>
      </Field>
      <Field label="Phone" htmlFor="u-phone" error={errors.phone}>
        <Input id="u-phone" type="tel" value={value.phone} onChange={set("phone")} />
      </Field>
      <Field label="Home branch" htmlFor="u-branch" error={errors.branchId}>
        <Select id="u-branch" value={value.branchId} onChange={(e) => onChange({ ...value, branchId: e.target.value, departmentId: "" })}>
          <option value="">No home branch</option>
          {branches.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      {can("branches.manage") && (
        <Field label="Department" htmlFor="u-dept" error={errors.departmentId} className="sm:col-span-2">
          <Select id="u-dept" value={value.departmentId} onChange={set("departmentId")}>
            <option value="">No department</option>
            {deptOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {extraBranches.length > 0 && (
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium text-ink">Additional branch access</legend>
          <p className="mb-2 text-xs text-ink-muted">The user can see and work on records in these branches as well as their home branch.</p>
          <div className="flex flex-wrap gap-2">
            {extraBranches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm text-ink">
                <input
                  type="checkbox"
                  className="accent-navy"
                  checked={value.branchIds.includes(b.id)}
                  onChange={() => onChange({ ...value, branchIds: toggle(value.branchIds, b.id) })}
                />
                {b.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium text-ink">Groups</legend>
        {!canAssignRoles && <p className="mb-2 text-xs text-ink-muted">Only users who can manage permissions may change these.</p>}
        {errors.roleIds && <p className="mb-2 text-xs text-danger">{errors.roleIds}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          {roles.data?.map((r) => (
            <label
              key={r.id}
              className="flex items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm text-ink has-[:disabled]:opacity-60"
            >
              <input
                type="checkbox"
                className="mt-0.5 accent-navy"
                disabled={!canAssignRoles}
                checked={value.roleIds.includes(r.id)}
                onChange={() => onChange({ ...value, roleIds: toggle(value.roleIds, r.id) })}
              />
              <span>
                <span className="font-medium">{r.name}</span>
                <span className="block text-xs text-ink-muted">{r.permissions.length} permissions</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
