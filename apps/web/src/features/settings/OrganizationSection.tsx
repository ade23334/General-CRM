import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

export default function OrganizationSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const org = useQuery(trpc.settings.organization.queryOptions());
  const [form, setForm] = useState({ name: "", timezone: "", currency: "" });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (org.data) setForm({ name: org.data.name, timezone: org.data.timezone, currency: org.data.currency });
  }, [org.data]);

  const save = useMutation(
    trpc.settings.updateOrganization.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.settings.organization.queryFilter());
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );
  const err = formError(save.error);

  if (org.isPending) return <Spinner />;
  if (org.isError) return <ErrorNotice error={org.error} />;

  return (
    <Panel>
      <PanelHeader title="Institution profile" description={`Organization code ${org.data.code}`} />
      <form
        className="grid max-w-2xl gap-4 p-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(form);
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Institution name" htmlFor="o-name" required error={err.fields.name} className="sm:col-span-2">
          <Input id="o-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Timezone" htmlFor="o-tz" required error={err.fields.timezone} hint="IANA name, e.g. Africa/Lusaka">
          <Input id="o-tz" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
        </Field>
        <Field label="Default currency" htmlFor="o-cur" required error={err.fields.currency} hint="3-letter ISO code, e.g. ZMW">
          <Input
            id="o-cur"
            value={form.currency}
            maxLength={3}
            onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
          />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>
            Save changes
          </Button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-positive" role="status">
              <Check className="size-4" /> Saved
            </span>
          )}
        </div>
      </form>
    </Panel>
  );
}
