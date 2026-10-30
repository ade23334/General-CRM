import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { DuplicateMatch } from "@mfcrm/contracts";
import { Button, ErrorNotice, PageHeader, Panel } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { CustomerFormFields, emptyCustomer, type CustomerFormValues } from "./CustomerFormFields";
import { DuplicateWarning, fieldErrors, formError } from "./shared";

export default function NewCustomer() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [values, setValues] = useState<CustomerFormValues>(emptyCustomer);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);

  const create = useMutation(
    trpc.customers.create.mutationOptions({
      onSuccess: async (result) => {
        if (!result.created) {
          setDuplicates(result.duplicates);
          return;
        }
        await queryClient.invalidateQueries(trpc.customers.pathFilter());
        navigate(`../${result.id}`, { replace: true });
      },
    }),
  );

  const submit = (confirmDuplicate: boolean) => create.mutate({ ...values, dateOfBirth: values.dateOfBirth || undefined, confirmDuplicate });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setDuplicates(null);
    submit(false);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="New customer"
        description="Most customers come from converted leads. Add one directly for walk-ins or migrated records."
        back={
          <Link to=".." relative="path" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
            <ArrowLeft className="size-4" aria-hidden /> Customers
          </Link>
        }
      />
      <Panel className="p-5 sm:p-6">
        <form onSubmit={onSubmit} className="space-y-5">
          <CustomerFormFields values={values} onChange={(p) => setValues((v) => ({ ...v, ...p }))} errors={fieldErrors(create.error)} mode="create" />
          <ErrorNotice error={formError(create.error)} />
          {duplicates ? (
            <DuplicateWarning duplicates={duplicates} onCancel={() => setDuplicates(null)} onContinue={() => submit(true)} continuing={create.isPending} />
          ) : (
            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <Link to=".." relative="path">
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Link>
              <Button type="submit" loading={create.isPending}>
                Save customer
              </Button>
            </div>
          )}
        </form>
      </Panel>
    </div>
  );
}
