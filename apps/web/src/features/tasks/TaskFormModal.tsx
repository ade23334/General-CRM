import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { TASK_PRIORITIES, TASK_RECURRENCES, TASK_TYPE_LABELS, TASK_TYPES, type TaskPriority, type TaskRecurrence, type TaskType } from "@mfcrm/contracts";
import { Button, Field, Input, Modal, Select, Spinner, Textarea } from "@/components/ui";
import { useDebounced, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "@/features/settings/shared";
import { PRIORITY_LABELS, RECURRENCE_LABELS, toLocalInput, useInvalidateTasks } from "./shared";

export interface TaskDefaults {
  leadId?: string;
  customerId?: string;
  opportunityId?: string;
  type?: "CALL" | "EMAIL" | "MEETING" | "FIELD_VISIT" | "BRANCH_VISIT" | "NOTE" | "OTHER";
  title?: string;
  dueAt?: Date;
}

type LinkKind = "none" | "lead" | "customer" | "opportunity";
type ReminderPreset = "none" | "at" | "15m" | "1h" | "1d" | "custom";
const PRESET_MINUTES: Record<Exclude<ReminderPreset, "none" | "custom">, number> = { at: 0, "15m": 15, "1h": 60, "1d": 1440 };
const PRESET_LABELS: Record<ReminderPreset, string> = {
  none: "No reminder",
  at: "At the due time",
  "15m": "15 minutes before",
  "1h": "1 hour before",
  "1d": "1 day before",
  custom: "Custom time…",
};

function presetFor(due: string, reminder: string): ReminderPreset {
  if (!reminder) return "none";
  if (!due) return "custom";
  const diff = (new Date(due).getTime() - new Date(reminder).getTime()) / 60_000;
  const match = (Object.entries(PRESET_MINUTES) as [ReminderPreset, number][]).find(([, m]) => Math.abs(m - diff) < 1);
  return match ? match[0] : "custom";
}

/** Searchable picker over leads or customers (the options endpoints return in-scope, active records). */
export function RecordPicker({ kind, value, onChange }: { kind: "lead" | "customer"; value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const trpc = useTRPC();
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const leads = useQuery({ ...trpc.leads.options.queryOptions({ search: q || undefined }), enabled: kind === "lead" && !value });
  const customers = useQuery({ ...trpc.customers.options.queryOptions({ search: q || undefined }), enabled: kind === "customer" && !value });
  const results = kind === "lead" ? leads : customers;

  if (value) {
    return (
      <div className="flex h-10 items-center justify-between rounded-lg border border-line bg-surface px-3 text-sm">
        <span className="truncate text-ink">{value.name}</span>
        <button type="button" onClick={() => onChange(null)} className="text-ink-muted hover:text-ink" aria-label="Clear">
          <X className="size-4" />
        </button>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-line">
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search className="size-4 text-ink-muted" aria-hidden />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${kind}s by name, phone or reference…`} className="h-10 w-full bg-transparent text-sm focus:outline-none" />
      </div>
      <ul className="max-h-40 overflow-y-auto py-1 text-sm">
        {results.isPending ? (
          <li className="px-3 py-2 text-ink-muted">Searching…</li>
        ) : results.data?.length ? (
          results.data.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onChange({ id: r.id, name: r.name })} className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-surface">
                <span className="truncate text-ink">{r.name}</span>
                <span className="ml-3 shrink-0 font-mono text-xs text-ink-muted">{r.reference}</span>
              </button>
            </li>
          ))
        ) : (
          <li className="px-3 py-2 text-ink-muted">No {kind}s found</li>
        )}
      </ul>
    </div>
  );
}

export default function TaskFormModal({ taskId, defaults, onClose }: { taskId?: string; defaults?: TaskDefaults; onClose: () => void }) {
  const trpc = useTRPC();
  const me = useMe();
  const invalidate = useInvalidateTasks();
  const editing = !!taskId;
  const existing = useQuery({ ...trpc.tasks.get.queryOptions({ id: taskId ?? "" }), enabled: editing });
  const users = useQuery(trpc.users.options.queryOptions());

  const lockedKind: LinkKind = defaults?.leadId ? "lead" : defaults?.customerId ? "customer" : defaults?.opportunityId ? "opportunity" : "none";
  const [title, setTitle] = useState(defaults?.title ?? "");
  const [type, setType] = useState<TaskType>(defaults?.type ?? "OTHER");
  const [priority, setPriority] = useState<TaskPriority>("NORMAL");
  const [due, setDue] = useState(toLocalInput(defaults?.dueAt));
  const [reminderPreset, setReminderPreset] = useState<ReminderPreset>("none");
  const [customReminder, setCustomReminder] = useState("");
  const [assignee, setAssignee] = useState("");
  const [recurrence, setRecurrence] = useState<TaskRecurrence>("NONE");
  const [description, setDescription] = useState("");
  const [linkKind, setLinkKind] = useState<LinkKind>(lockedKind);
  const [linkValue, setLinkValue] = useState<{ id: string; name: string } | null>(null);

  // Load the task being edited into the form once.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!existing.data || loaded) return;
    const t = existing.data;
    setTitle(t.title);
    setType(t.type);
    setPriority(t.priority);
    const dueLocal = toLocalInput(t.dueAt);
    const remLocal = toLocalInput(t.reminderAt);
    setDue(dueLocal);
    const preset = presetFor(dueLocal, remLocal);
    setReminderPreset(preset);
    if (preset === "custom") setCustomReminder(remLocal);
    setAssignee(t.assignedTo?.id ?? "");
    setRecurrence(t.recurrence);
    setDescription(t.description ?? "");
    setLoaded(true);
  }, [existing.data, loaded]);

  useEffect(() => {
    if (!editing && !assignee && me) setAssignee(me.id);
  }, [editing, assignee, me]);

  const reminderAt = useMemo(() => {
    if (reminderPreset === "none") return null;
    if (reminderPreset === "custom") return customReminder ? new Date(customReminder) : null;
    if (!due) return null;
    return new Date(new Date(due).getTime() - PRESET_MINUTES[reminderPreset] * 60_000);
  }, [reminderPreset, customReminder, due]);

  const create = useMutation(trpc.tasks.create.mutationOptions({ onSuccess: () => (invalidate(), onClose()) }));
  const update = useMutation(trpc.tasks.update.mutationOptions());
  const reassign = useMutation(trpc.tasks.reassign.mutationOptions());
  const [saving, setSaving] = useState(false);
  const mutationError = create.error ?? update.error ?? reassign.error;
  const err = formError(mutationError);

  const needsDue = reminderPreset !== "none" && reminderPreset !== "custom" && !due;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const common = {
      title,
      description: description || undefined,
      type,
      priority,
      dueAt: due ? new Date(due) : undefined,
      reminderAt: reminderAt ?? undefined,
      recurrence,
    };
    if (!editing) {
      const link = linkKind === "none" ? {} : lockedKind !== "none" ? { leadId: defaults?.leadId, customerId: defaults?.customerId, opportunityId: defaults?.opportunityId } : { [`${linkKind}Id`]: linkValue?.id };
      create.mutate({ ...common, assignedToId: assignee || undefined, ...link });
      return;
    }
    setSaving(true);
    try {
      await update.mutateAsync({ id: taskId!, ...common });
      if (assignee && assignee !== existing.data?.assignedTo?.id) await reassign.mutateAsync({ id: taskId!, assignedToId: assignee });
      invalidate();
      onClose();
    } catch {
      // Errors are shown from the mutation state.
    } finally {
      setSaving(false);
    }
  }

  const pending = create.isPending || saving;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? "Edit task" : "New task"}
      description={editing ? existing.data?.reference : "Plan a call, visit or to-do. You can link it to a lead or customer."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="task-form" loading={pending} disabled={needsDue || (editing && !loaded)}>
            {editing ? "Save changes" : "Create task"}
          </Button>
        </>
      }
    >
      {editing && existing.isPending ? (
        <Spinner />
      ) : (
        <form id="task-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          <FormErrorNotice message={err.message} />
          <Field label="Title" htmlFor="task-title" required error={err.fields.title} className="sm:col-span-2">
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Call Namakau about her payslips" required autoFocus />
          </Field>

          <Field label="Type" htmlFor="task-type">
            <Select id="task-type" value={type} onChange={(e) => setType(e.target.value as TaskType)}>
              {TASK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="task-priority">
            <Select id="task-priority" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Due" htmlFor="task-due" error={err.fields.dueAt}>
            <Input id="task-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Reminder" htmlFor="task-reminder" error={err.fields.reminderAt ?? (needsDue ? "Set a due time for this reminder" : undefined)}>
            <Select id="task-reminder" value={reminderPreset} onChange={(e) => setReminderPreset(e.target.value as ReminderPreset)}>
              {(Object.keys(PRESET_LABELS) as ReminderPreset[]).map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
          {reminderPreset === "custom" && (
            <Field label="Remind me at" htmlFor="task-custom-reminder" className="sm:col-span-2">
              <Input id="task-custom-reminder" type="datetime-local" value={customReminder} onChange={(e) => setCustomReminder(e.target.value)} />
            </Field>
          )}

          <Field label="Assigned to" htmlFor="task-assignee">
            <Select id="task-assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              {users.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.id === me?.id ? " (me)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Repeats" htmlFor="task-recurrence" error={err.fields.recurrence} hint={recurrence !== "NONE" ? "The next one is created when this one is completed." : undefined}>
            <Select id="task-recurrence" value={recurrence} onChange={(e) => setRecurrence(e.target.value as TaskRecurrence)}>
              {TASK_RECURRENCES.map((r) => (
                <option key={r} value={r}>
                  {RECURRENCE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>

          {!editing && (
            <Field label="Linked to" className="sm:col-span-2" error={err.fields.leadId}>
              {lockedKind !== "none" ? (
                <p className="flex h-10 items-center rounded-lg border border-line bg-surface px-3 text-sm text-ink-muted">This {lockedKind}</p>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-1.5">
                    {(["none", "lead", "customer"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          setLinkKind(k);
                          setLinkValue(null);
                        }}
                        className={`rounded-full border px-3 py-1 text-sm ${linkKind === k ? "border-navy bg-navy text-white" : "border-line text-ink-muted hover:bg-surface"}`}
                      >
                        {k === "none" ? "Nothing" : k === "lead" ? "Lead" : "Customer"}
                      </button>
                    ))}
                  </div>
                  {(linkKind === "lead" || linkKind === "customer") && <RecordPicker kind={linkKind} value={linkValue} onChange={setLinkValue} />}
                </div>
              )}
            </Field>
          )}

          <Field label="Notes" htmlFor="task-description" className="sm:col-span-2">
            <Textarea id="task-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs doing, documents to bring, etc." />
          </Field>
        </form>
      )}
    </Modal>
  );
}
