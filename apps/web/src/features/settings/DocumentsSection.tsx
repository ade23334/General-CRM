import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ListChecks } from "lucide-react";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

/** Settings → Documents: retention period, and a link to the document type list. */
export default function DocumentsSection() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const options = useQuery(trpc.documents.options.queryOptions());
  const [years, setYears] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (options.data && years === null) setYears(String(options.data.retentionYears));
  }, [options.data, years]);

  const save = useMutation(
    trpc.documents.updateRetention.mutationOptions({
      onSuccess: async () => {
        await qc.invalidateQueries(trpc.documents.options.queryFilter());
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );
  const err = formError(save.error);

  if (options.isError) return <ErrorNotice error={options.error} />;
  if (options.isPending || years === null) return <Spinner />;

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader
          title="Retention period"
          description="How long documents are kept after a customer's relationship ends (status set to Inactive or Archived). After that they appear under Documents → Retention review, where someone with disposal rights decides whether to delete the file. Nothing is deleted automatically."
        />
        <form
          className="flex flex-wrap items-end gap-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ retentionYears: Number(years) });
          }}
        >
          <FormErrorNotice message={err.message} />
          <Field label="Keep documents for" htmlFor="retention-years" error={err.fields.retentionYears} hint="Applies to retention dates set from now on.">
            <div className="flex items-center gap-2">
              <Input id="retention-years" type="number" min={1} max={50} step={1} value={years} onChange={(e) => setYears(e.target.value)} className="w-24" />
              <span className="text-sm text-ink-muted">years</span>
            </div>
          </Field>
          <div className="flex items-center gap-3 pb-0.5">
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
            {saved && (
              <span className="flex items-center gap-1 text-sm text-positive" role="status">
                <Check className="size-4" /> Saved
              </span>
            )}
          </div>
        </form>
      </Panel>

      <Panel>
        <PanelHeader title="Document types" description={`Staff choose one when uploading. Currently: ${options.data.types.join(", ")}.`} />
        <div className="p-5">
          <Link to="/settings/lists/DOCUMENT_TYPE" className="inline-flex items-center gap-2 text-sm font-medium text-link hover:text-navy">
            <ListChecks className="size-4" aria-hidden /> Edit document types
          </Link>
        </div>
      </Panel>
    </div>
  );
}
