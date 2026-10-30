import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { DuplicateMatch } from "@mfcrm/contracts";
import { Button, ErrorNotice, PageHeader, Panel } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { DuplicateWarning, fieldErrors, formError } from "../customers/shared";
import { AssignmentFields, CaptureFields, emptyLead, type NewLeadValues } from "./LeadFormFields";
import { useServices } from "./lookups";
import { hasFieldErrors, phaseDetails } from "./ServiceFields";

/** Creating a lead is phase 1 of the journey (Capture). */
export default function NewLead() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [values, setValues] = useState<NewLeadValues>(emptyLead);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const patch = (p: Partial<NewLeadValues>) => setValues((v) => ({ ...v, ...p }));

  const create = useMutation(
    trpc.leads.create.mutationOptions({
      onSuccess: async (result) => {
        if (!result.created) {
          setDuplicates(result.duplicates);
          return;
        }
        await queryClient.invalidateQueries(trpc.leads.pathFilter());
        // Tell the lead page when the lead was credited to a campaign automatically.
        navigate(`../${result.id}`, { replace: true, state: result.campaignAutoLinked ? { campaignAutoLinked: result.campaignAutoLinked } : undefined });
      },
    }),
  );

  const services = useServices();
  const fields = services.data?.find((s) => s.id === values.serviceId)?.formFields ?? [];
  // Only the answers to questions currently shown are sent; the server validates them again.
  const submit = (confirmDuplicate: boolean) =>
    create.mutate({ ...values, serviceDetails: phaseDetails(fields, values.serviceDetails, "CAPTURE"), confirmDuplicate });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (hasFieldErrors(fields, values.serviceDetails, "CAPTURE")) return; // inline errors are already shown
    setDuplicates(null);
    submit(false);
  }

  const errors = fieldErrors(create.error);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="New lead"
        description="Phase 1 of 5 — Capture: who the prospect is, how they found us and which service they want."
        back={
          <Link to=".." relative="path" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
            <ArrowLeft className="size-4" aria-hidden /> Leads
          </Link>
        }
      />
      <Panel className="p-5 sm:p-6">
        <form onSubmit={onSubmit} className="space-y-5">
          <CaptureFields values={values} onChange={patch} errors={errors} />
          <div className="border-t border-line pt-5">
            <AssignmentFields values={values} onChange={patch} errors={errors} />
          </div>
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
                Save lead
              </Button>
            </div>
          )}
        </form>
      </Panel>
    </div>
  );
}
