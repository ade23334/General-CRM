import { useQuery } from "@tanstack/react-query";
import type { CustomerType } from "@mfcrm/contracts";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";

export interface CustomerFormValues {
  customerType: CustomerType;
  firstName: string;
  middleName: string;
  lastName: string;
  businessName: string;
  dateOfBirth: string;
  primaryPhone: string;
  primaryEmail: string;
  ownerId: string;
  branchId: string;
  notes: string;
}

export const emptyCustomer: CustomerFormValues = {
  customerType: "INDIVIDUAL",
  firstName: "",
  middleName: "",
  lastName: "",
  businessName: "",
  dateOfBirth: "",
  primaryPhone: "",
  primaryEmail: "",
  ownerId: "",
  branchId: "",
  notes: "",
};

export function CustomerFormFields({
  values,
  onChange,
  errors,
  mode,
}: {
  values: CustomerFormValues;
  onChange: (patch: Partial<CustomerFormValues>) => void;
  errors: Record<string, string>;
  mode: "create" | "edit";
}) {
  const trpc = useTRPC();
  const users = useQuery(trpc.users.options.queryOptions());
  const branches = useQuery({ ...trpc.branches.options.queryOptions(), enabled: mode === "create" });
  const set = (key: keyof CustomerFormValues) => (e: { target: { value: string } }) => onChange({ [key]: e.target.value });
  const individual = values.customerType === "INDIVIDUAL";

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Customer type" htmlFor="customer-type" className="sm:col-span-2">
        <div id="customer-type" className="flex gap-2">
          {(["INDIVIDUAL", "BUSINESS"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onChange({ customerType: t })}
              aria-pressed={values.customerType === t}
              className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                values.customerType === t ? "border-navy bg-brand-tint text-navy" : "border-line bg-white text-ink-muted hover:bg-surface"
              }`}
            >
              {t === "INDIVIDUAL" ? "Individual" : "Business"}
            </button>
          ))}
        </div>
      </Field>

      {individual ? (
        <>
          <Field label="First name" htmlFor="firstName" required error={errors.firstName}>
            <Input id="firstName" value={values.firstName} onChange={set("firstName")} autoComplete="off" />
          </Field>
          <Field label="Last name" htmlFor="lastName" required error={errors.lastName}>
            <Input id="lastName" value={values.lastName} onChange={set("lastName")} autoComplete="off" />
          </Field>
          <Field label="Middle name" htmlFor="middleName" error={errors.middleName}>
            <Input id="middleName" value={values.middleName} onChange={set("middleName")} autoComplete="off" />
          </Field>
          <Field label="Date of birth" htmlFor="dateOfBirth" error={errors.dateOfBirth}>
            <Input id="dateOfBirth" type="date" value={values.dateOfBirth} onChange={set("dateOfBirth")} />
          </Field>
        </>
      ) : (
        <Field label="Business name" htmlFor="businessName" required error={errors.businessName ?? errors.firstName} className="sm:col-span-2">
          <Input id="businessName" value={values.businessName} onChange={set("businessName")} autoComplete="off" />
        </Field>
      )}

      <Field label="Phone" htmlFor="primaryPhone" error={errors.primaryPhone} hint="e.g. 0977 123 456">
        <Input id="primaryPhone" type="tel" value={values.primaryPhone} onChange={set("primaryPhone")} autoComplete="off" />
      </Field>
      <Field label="Email" htmlFor="primaryEmail" error={errors.primaryEmail}>
        <Input id="primaryEmail" type="email" value={values.primaryEmail} onChange={set("primaryEmail")} autoComplete="off" />
      </Field>

      <Field label="Relationship owner" htmlFor="ownerId" hint={mode === "create" ? "Defaults to you" : undefined}>
        <Select id="ownerId" value={values.ownerId} onChange={set("ownerId")}>
          <option value="">{mode === "create" ? "Me" : "Unassigned"}</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      </Field>
      {mode === "create" && (
        <Field label="Branch" htmlFor="branchId" hint="Defaults to your branch" error={errors.branchId}>
          <Select id="branchId" value={values.branchId} onChange={set("branchId")}>
            <option value="">My branch</option>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <Field label="Notes" htmlFor="notes" className="sm:col-span-2" error={errors.notes}>
        <Textarea id="notes" value={values.notes} onChange={set("notes")} />
      </Field>
    </div>
  );
}
