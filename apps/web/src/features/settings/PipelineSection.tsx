import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from "lucide-react";
import { Button, ErrorNotice, Input, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

export default function PipelineSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const stages = useQuery(trpc.settings.pipelineStages.queryOptions());
  const [draft, setDraft] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (stages.data) setDraft(stages.data);
  }, [stages.data]);

  const save = useMutation(
    trpc.settings.updatePipelineStages.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.settings.pipelineStages.queryFilter());
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );
  const err = formError(save.error);

  if (stages.isPending) return <Spinner />;
  if (stages.isError) return <ErrorNotice error={stages.error} />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(stages.data);
  const move = (i: number, by: number) =>
    setDraft((d) => {
      const next = [...d];
      const [item] = next.splice(i, 1);
      next.splice(i + by, 0, item!);
      return next;
    });

  return (
    <Panel>
      <PanelHeader
        title="Opportunity pipeline"
        description="Stages an opportunity moves through, in order. A stage that still has open opportunities can't be removed or renamed."
      />
      <form
        className="max-w-xl space-y-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ stages: draft.map((s) => s.trim()) });
        }}
      >
        <FormErrorNotice message={err.message ?? err.fields.stages} />
        <ol className="space-y-2">
          {draft.map((stage, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="w-6 text-right text-sm tabular-nums text-ink-muted">{i + 1}.</span>
              <Input
                value={stage}
                aria-label={`Stage ${i + 1} name`}
                maxLength={40}
                onChange={(e) => setDraft((d) => d.map((s, j) => (j === i ? e.target.value : s)))}
              />
              <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${stage} up`}>
                <ArrowUp className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={i === draft.length - 1}
                onClick={() => move(i, 1)}
                aria-label={`Move ${stage} down`}
              >
                <ArrowDown className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={draft.length <= 1}
                onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                aria-label={`Remove ${stage}`}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
        <Button type="button" variant="secondary" size="sm" disabled={draft.length >= 20} onClick={() => setDraft((d) => [...d, ""])}>
          <Plus className="size-4" /> Add stage
        </Button>
        <div className="flex items-center gap-3 border-t border-line pt-4">
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            Save pipeline
          </Button>
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => setDraft(stages.data)}>
              Discard changes
            </Button>
          )}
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
