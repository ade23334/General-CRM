// Log a call/meeting/visit, optionally completing a task and scheduling a follow-up.
import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACTIVITY_TYPE_LABELS, type ActivityType } from "@mfcrm/contracts";
import { Button, ErrorNotice, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { TYPE_ICONS, toLocalInput } from "../shared";

export interface ActivityDefaults {
  leadId?: string;
  customerId?: string;
  opportunityId?: string;
  taskId?: string;
  type?: "CALL" | "EMAIL" | "MEETING" | "FIELD_VISIT" | "BRANCH_VISIT" | "NOTE" | "OTHER";
  subject?: string;
}

const PICKABLE: ActivityType[] = ["CALL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT", "EMAIL", "NOTE"];
const TIMED = new Set<ActivityType>(["CALL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT"]);
const FOLLOW_UP_TYPES: ActivityType[] = ["CALL", "MEETING", "FIELD_VISIT", "EMAIL", "OTHER"];

type LinkKind = "lead" | "customer";

/** Searchable lead/customer picker used when the modal isn't opened from a record. */
function RecordPicker({ value, onChange }: { value: { kind: LinkKind; id: string; name: string } | null; onChange: (v: { kind: LinkKind; id: string; name: string } | null) => void }) {
  const trpc = useTRPC();
  const [kind, setKind] = useState<LinkKind>("customer");
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 250);
  const leads = useQuery({ ...trpc.leads.options.queryOptions({ search: q || undefined }), enabled: kind === "lead" && !value });
  const customers = useQuery({ ...trpc.customers.options.queryOptions({ search: q || undefined }), enabled: kind === "customer" && !value });
  const options = (kind === "lead" ? leads.data : customers.data) ?? [];

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2 text-sm">
        <span>
          <span className="text-ink-muted">{value.kind === "lead" ? "Lead" : "Customer"}: </span>
          <span className="font-medium text-ink">{value.name}</span>
        </span>
        <button type="button" onClick={() => onChange(null)} className="text-link hover:underline">
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Select value={kind} onChange={(e) => setKind(e.target.value as LinkKind)} className="w-36" aria-label="Record type">
          <option value="customer">Customer</option>
          <option value="lead">Lead</option>
        </Select>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${kind}s…`} aria-label="Search records" />
      </div>
      {options.length > 0 && (
        <ul className="max-h-40 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" onClick={() => onChange({ kind, id: o.id, name: o.name })} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-surface">
                <span className="text-ink">{o.name}</span>
                <span className="font-mono text-xs text-ink-muted">{o.reference}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function LogActivityModal({ defaults, onClose, onLogged }: { defaults?: ActivityDefaults; onClose: () => void; onLogged?: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const fixedLink = !!(defaults?.leadId || defaults?.customerId || defaults?.opportunityId);

  const [type, setType] = useState<ActivityType>(defaults?.type && defaults.type !== "OTHER" ? defaults.type : "CALL");
  const [subject, setSubject] = useState(defaults?.subject ?? "");
  const [when, setWhen] = useState(toLocalInput(new Date()));
  const [duration, setDuration] = useState("");
  const [outcome, setOutcome] = useState("");
  const [notes, setNotes] = useState("");
  const [picked, setPicked] = useState<{ kind: LinkKind; id: string; name: string } | null>(null);
  const [followUp, setFollowUp] = useState(false);
  const [fuTitle, setFuTitle] = useState("");
  const [fuDue, setFuDue] = useState(toLocalInput(new Date(Date.now() + 2 * 86_400_000)));
  const [fuType, setFuType] = useState<ActivityType>("CALL");
  const [error, setError] = useState<{ message: string } | null>(null);

  const subjectPlaceholder = useMemo(() => ACTIVITY_TYPE_LABELS[type], [type]);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries(trpc.tasks.pathFilter()),
      queryClient.invalidateQueries(trpc.customers.pathFilter()),
      queryClient.invalidateQueries(trpc.leads.pathFilter()),
      queryClient.invalidateQueries(trpc.dashboard.pathFilter()),
    ]);
  const logActivity = useMutation(trpc.tasks.activities.create.mutationOptions());
  const createTask = useMutation(trpc.tasks.create.mutationOptions());
  const busy = logActivity.isPending || createTask.isPending;

  const link = fixedLink
    ? { leadId: defaults?.leadId, customerId: defaults?.customerId, opportunityId: defaults?.opportunityId }
    : picked
      ? picked.kind === "lead"
        ? { leadId: picked.id }
        : { customerId: picked.id }
      : {};

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const minutes = duration ? Number(duration) : null;
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1)) return setError({ message: "Duration must be a whole number of minutes." });
    if (followUp && fuTitle.trim().length < 2) return setError({ message: "Give the follow-up task a title." });
    try {
      await logActivity.mutateAsync({
        type,
        subject: subject.trim() || subjectPlaceholder,
        description: notes,
        occurredAt: new Date(when),
        durationMinutes: TIMED.has(type) ? minutes : null,
        outcome,
        taskId: defaults?.taskId,
        ...link,
      });
      if (followUp) {
        await createTask.mutateAsync({
          title: fuTitle.trim(),
          type: fuType,
          priority: "NORMAL",
          recurrence: "NONE",
          dueAt: fuDue ? new Date(fuDue) : undefined,
          ...link,
        });
      }
      await invalidate();
      onLogged?.();
      onClose();
    } catch (err) {
      setError(err as { message: string });
      await invalidate();
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={defaults?.taskId ? "Complete task and log activity" : "Log activity"}
      description="Record a call, meeting or visit that has already happened."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="log-activity-form" loading={busy}>
            {defaults?.taskId ? "Complete and log" : "Log activity"}
          </Button>
        </>
      }
    >
      <form id="log-activity-form" onSubmit={submit} className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">Type</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="radiogroup" aria-label="Activity type">
            {PICKABLE.map((t) => {
              const Icon = TYPE_ICONS[t];
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={type === t}
                  onClick={() => setType(t)}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-lg border px-2 py-2.5 text-xs font-medium transition-colors",
                    type === t ? "border-navy bg-brand-tint text-navy" : "border-line text-ink-muted hover:bg-surface hover:text-ink",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {ACTIVITY_TYPE_LABELS[t]}
                </button>
              );
            })}
          </div>
        </div>

        <Field label="Subject" htmlFor="act-subject">
          <Input id="act-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={subjectPlaceholder} maxLength={200} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="When" htmlFor="act-when" required>
            <Input id="act-when" type="datetime-local" value={when} max={toLocalInput(new Date())} onChange={(e) => setWhen(e.target.value)} required />
          </Field>
          {TIMED.has(type) && (
            <Field label="Duration (minutes)" htmlFor="act-duration">
              <Input id="act-duration" type="number" min={1} max={1440} inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} />
            </Field>
          )}
        </div>

        <Field label="Outcome" htmlFor="act-outcome" hint="e.g. Interested, will bring payslips on Friday">
          <Input id="act-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={500} />
        </Field>
        <Field label="Notes" htmlFor="act-notes">
          <Textarea id="act-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} className="min-h-20" />
        </Field>

        {!fixedLink && !defaults?.taskId && (
          <Field label="Linked to (optional)">
            <RecordPicker value={picked} onChange={setPicked} />
          </Field>
        )}

        <div className="rounded-lg border border-line">
          <label className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm font-medium text-ink">
            <input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} className="size-4 accent-navy" />
            Schedule a follow-up task
          </label>
          {followUp && (
            <div className="grid gap-4 border-t border-line p-3 sm:grid-cols-2">
              <Field label="Task" htmlFor="fu-title" required className="sm:col-span-2">
                <Input id="fu-title" value={fuTitle} onChange={(e) => setFuTitle(e.target.value)} placeholder="e.g. Collect payslips" maxLength={200} />
              </Field>
              <Field label="Due" htmlFor="fu-due">
                <Input id="fu-due" type="datetime-local" value={fuDue} onChange={(e) => setFuDue(e.target.value)} />
              </Field>
              <Field label="Type" htmlFor="fu-type">
                <Select id="fu-type" value={fuType} onChange={(e) => setFuType(e.target.value as ActivityType)}>
                  {FOLLOW_UP_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ACTIVITY_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
        </div>

        <ErrorNotice error={error} />
      </form>
    </Modal>
  );
}
