import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Info, Plus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import {
  DEFAULT_JOURNEY_CHECKLISTS,
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  type JourneyChecklists,
  type LeadJourneyPhase,
} from "@mfcrm/contracts";
import { Button, ErrorNotice, Input, Panel, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ConfirmModal, formError } from "./shared";

const MAX_ITEMS = 20;

/** Draft item: `id` is set for saved items and must be kept; `key` is only for React. */
interface DraftItem {
  key: string;
  id?: string;
  label: string;
  required: boolean;
}
type Draft = Record<LeadJourneyPhase, DraftItem[]>;

let keySeq = 0;
const nextKey = () => `k${++keySeq}`;

function toDraft(checklists: JourneyChecklists): Draft {
  const draft = {} as Draft;
  for (const phase of LEAD_JOURNEY_PHASES) {
    draft[phase] = checklists[phase].map((i) => ({ key: nextKey(), id: i.id, label: i.label, required: i.required }));
  }
  return draft;
}

const serialize = (d: Draft) =>
  JSON.stringify(LEAD_JOURNEY_PHASES.map((p) => d[p].map((i) => [i.id ?? null, i.label.trim(), i.required])));

function PhaseCard({
  index,
  phase,
  items,
  onChange,
}: {
  index: number;
  phase: LeadJourneyPhase;
  items: DraftItem[];
  onChange: (items: DraftItem[]) => void;
}) {
  const [newLabel, setNewLabel] = useState("");
  const info = LEAD_JOURNEY_PHASE_INFO[phase];
  const requiredCount = items.filter((i) => i.required).length;

  function add(e: FormEvent) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label || items.length >= MAX_ITEMS) return;
    onChange([...items, { key: nextKey(), label, required: true }]);
    setNewLabel("");
  }
  const update = (i: number, patch: Partial<DraftItem>) => onChange(items.map((item, j) => (j === i ? { ...item, ...patch } : item)));
  function move(i: number, delta: -1 | 1) {
    const next = [...items];
    const t = i + delta;
    if (t < 0 || t >= next.length) return;
    [next[i], next[t]] = [next[t]!, next[i]!];
    onChange(next);
  }

  return (
    <Panel>
      <div className="flex items-start gap-4 border-b border-line px-5 py-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-navy font-display text-sm font-bold text-white" aria-hidden>
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-ink">
            <span className="sr-only">Phase {index + 1}: </span>
            {info.label}
          </h3>
          <p className="mt-0.5 text-sm text-ink-muted">{info.description}</p>
        </div>
        <p className="shrink-0 text-xs text-ink-muted">
          {items.length} item{items.length === 1 ? "" : "s"} · {requiredCount} required
        </p>
      </div>

      {items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-muted">No checklist for this phase. Officers can move on once the phase's details are filled in.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item, i) => (
            <li key={item.key} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="grid size-6 place-items-center rounded text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                  aria-label={`Move "${item.label}" up`}
                >
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === items.length - 1}
                  className="grid size-6 place-items-center rounded text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                  aria-label={`Move "${item.label}" down`}
                >
                  <ArrowDown className="size-3.5" />
                </button>
              </div>
              <div className="min-w-[12rem] flex-1">
                <label className="sr-only" htmlFor={`ci-${item.key}`}>
                  Checklist item
                </label>
                <Input
                  id={`ci-${item.key}`}
                  value={item.label}
                  maxLength={160}
                  onChange={(e) => update(i, { label: e.target.value })}
                  className={cn(!item.label.trim() && "border-danger")}
                />
              </div>
              <label className="flex shrink-0 items-center gap-2 text-sm text-ink">
                <input type="checkbox" className="size-4 accent-navy" checked={item.required} onChange={(e) => update(i, { required: e.target.checked })} />
                Required to move on
              </label>
              <button
                type="button"
                onClick={() => onChange(items.filter((_, j) => j !== i))}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-red-50 hover:text-danger"
                aria-label={`Remove "${item.label}"`}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex flex-wrap gap-2 border-t border-line px-5 py-3">
        <label className="sr-only" htmlFor={`new-${phase}`}>
          New checklist item for {info.label}
        </label>
        <Input
          id={`new-${phase}`}
          className="min-w-0 flex-1"
          value={newLabel}
          maxLength={160}
          placeholder={items.length >= MAX_ITEMS ? `Maximum ${MAX_ITEMS} items` : "Add a checklist item…"}
          disabled={items.length >= MAX_ITEMS}
          onChange={(e) => setNewLabel(e.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={!newLabel.trim() || items.length >= MAX_ITEMS}>
          <Plus className="size-4" /> Add
        </Button>
      </form>
    </Panel>
  );
}

export default function JourneySection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const journey = useQuery(trpc.settings.leadJourney.queryOptions());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  const saved = useMemo(() => {
    if (!journey.data) return null;
    const checklists = {} as JourneyChecklists;
    for (const p of journey.data) checklists[p.phase] = p.checklist;
    return checklists;
  }, [journey.data]);

  // Load (and reload after saving) the server state into the editor.
  useEffect(() => {
    if (!saved) return;
    const d = toDraft(saved);
    setDraft(d);
    setSavedSnapshot(serialize(d));
  }, [saved]);

  const save = useMutation(
    trpc.settings.updateJourneyChecklists.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.settings.pathFilter()),
    }),
  );

  if (journey.isPending || !draft) {
    return journey.isError ? <ErrorNotice error={journey.error} /> : <Spinner />;
  }

  const dirty = serialize(draft) !== savedSnapshot;
  const savedIds = new Set(LEAD_JOURNEY_PHASES.flatMap((p) => saved?.[p].map((i) => i.id) ?? []));
  const keptIds = new Set(LEAD_JOURNEY_PHASES.flatMap((p) => draft[p].map((i) => i.id).filter(Boolean)));
  const removedCount = [...savedIds].filter((id) => !keptIds.has(id)).length;
  const hasBlank = LEAD_JOURNEY_PHASES.some((p) => draft[p].some((i) => !i.label.trim()));

  const payload = (d: Draft) => {
    const out = {} as Record<LeadJourneyPhase, { id?: string; label: string; required: boolean }[]>;
    for (const p of LEAD_JOURNEY_PHASES) out[p] = d[p].map((i) => ({ ...(i.id ? { id: i.id } : {}), label: i.label.trim(), required: i.required }));
    return out;
  };
  const err = formError(save.error);

  return (
    <div className="space-y-5">
      <Panel className="p-5">
        <div className="flex gap-3">
          <Info className="mt-0.5 size-5 shrink-0 text-link" aria-hidden />
          <div className="space-y-1 text-sm text-ink">
            <p className="font-semibold">How the lead journey works</p>
            <p className="text-ink-muted">
              Every lead moves through the same five phases in order. The phases are fixed; you decide what officers must confirm in
              each one. A lead can't move to the next phase until every <strong className="text-ink">required</strong> item in its
              current phase is ticked. Optional items are shown as reminders.
            </p>
          </div>
        </div>
      </Panel>

      {LEAD_JOURNEY_PHASES.map((phase, i) => (
        <PhaseCard key={phase} index={i} phase={phase} items={draft[phase]} onChange={(items) => setDraft({ ...draft, [phase]: items })} />
      ))}

      <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-5 py-3 shadow-lg">
        <div className="min-w-0 flex-1 text-sm">
          {err.message ? (
            <p role="alert" className="text-danger">
              {err.message}
            </p>
          ) : removedCount > 0 && dirty ? (
            <p className="flex items-start gap-2 text-[#8a5a0b]">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {removedCount} item{removedCount === 1 ? "" : "s"} will be removed. Ticks already recorded on leads are kept for the record but no longer
              shown.
            </p>
          ) : hasBlank ? (
            <p className="text-danger">Checklist items can't be blank.</p>
          ) : (
            <p className="text-ink-muted">{dirty ? "You have unsaved changes." : save.isSuccess ? "Saved." : "No changes."}</p>
          )}
        </div>
        <Button variant="ghost" onClick={() => setConfirmReset(true)}>
          <RotateCcw className="size-4" /> Reset to defaults
        </Button>
        <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => saved && setDraft(toDraft(saved))}>
          Discard
        </Button>
        <Button disabled={!dirty || hasBlank} loading={save.isPending} onClick={() => save.mutate(payload(draft))}>
          Save checklists
        </Button>
      </div>

      <ConfirmModal
        open={confirmReset}
        title="Reset checklists to defaults?"
        description="This replaces every phase's checklist with the built-in defaults. Ticks already recorded on leads against removed items are kept but no longer shown."
        confirmLabel="Reset"
        danger
        loading={save.isPending}
        error={err.message}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => save.mutate(payload(toDraft(DEFAULT_JOURNEY_CHECKLISTS)), { onSuccess: () => setConfirmReset(false) })}
      />
    </div>
  );
}
