import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ListChecks } from "lucide-react";
import { TICKET_PRIORITIES, type TicketPriority, type TicketSla } from "@mfcrm/contracts";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

const LABELS: Record<TicketPriority, string> = { CRITICAL: "Critical", HIGH: "High", NORMAL: "Normal", LOW: "Low" };
const ORDER = [...TICKET_PRIORITIES].reverse();
const asText = (h: number) => (h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`);

/** Settings → Support: deadline per priority, and a link to the ticket category list. */
export default function SupportSection() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const options = useQuery(trpc.support.options.queryOptions());
  const [form, setForm] = useState<Record<TicketPriority, string> | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (options.data && !form) setForm(Object.fromEntries(TICKET_PRIORITIES.map((p) => [p, String(options.data.sla[p])])) as Record<TicketPriority, string>);
  }, [options.data, form]);

  const save = useMutation(
    trpc.support.updateSla.mutationOptions({
      onSuccess: async () => {
        await qc.invalidateQueries(trpc.support.options.queryFilter());
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );
  const err = formError(save.error);

  if (options.isPending || !form) return <Spinner />;
  if (options.isError) return <ErrorNotice error={options.error} />;

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader
          title="Ticket deadlines"
          description="How long staff have to resolve a ticket, by priority, counted from when it's logged (or reopened). Changes apply to new tickets and to tickets whose priority changes."
        />
        <form
          className="grid max-w-2xl gap-4 p-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form as unknown as TicketSla);
          }}
        >
          <FormErrorNotice message={err.message} />
          {ORDER.map((p) => {
            const n = Number(form[p]);
            return (
              <Field key={p} label={`${LABELS[p]} priority`} htmlFor={`sla-${p}`} error={err.fields[p]} hint={Number.isInteger(n) && n > 0 ? `= ${asText(n)}` : "Whole hours"}>
                <div className="flex items-center gap-2">
                  <Input id={`sla-${p}`} type="number" min={1} max={2160} step={1} value={form[p]} onChange={(e) => setForm({ ...form, [p]: e.target.value })} className="w-28" />
                  <span className="text-sm text-ink-muted">hours</span>
                </div>
              </Field>
            );
          })}
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button type="submit" loading={save.isPending}>
              Save deadlines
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
        <PanelHeader title="Ticket categories" description={`Staff pick one when logging a ticket. Currently: ${options.data.categories.join(", ")}.`} />
        <div className="p-5">
          <Link to="/settings/lists/TICKET_CATEGORY" className="inline-flex items-center gap-2 text-sm font-medium text-link hover:text-navy">
            <ListChecks className="size-4" aria-hidden /> Edit ticket categories
          </Link>
        </div>
      </Panel>
    </div>
  );
}
