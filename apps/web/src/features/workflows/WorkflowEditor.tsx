import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import {
  CONDITION_OPERATORS,
  validateWorkflowDefinition,
  WORKFLOW_ACTIONS,
  WORKFLOW_TRIGGER_CODES,
  type ConditionOperator,
  type FieldType,
  type WorkflowAction,
  type WorkflowActionType,
  type WorkflowCondition,
  type WorkflowDefinitionInput,
  type WorkflowTrigger,
} from "@mfcrm/contracts";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { triggerLabel, triggerOf, useInvalidateWorkflows } from "./shared";

const NEW_ACTION: Record<WorkflowActionType, WorkflowAction> = {
  notify_users: { type: "notify_users", recipients: "record_owner", userIds: [], title: "", body: "" },
  create_task: { type: "create_task", assignTo: "record_owner", title: "", dueInHours: 24, priority: "NORMAL" },
  assign_owner: { type: "assign_owner", userId: "" },
  send_sms: { type: "send_sms", body: "" },
};

const blank: WorkflowDefinitionInput = { name: "", description: undefined, trigger: "lead.created", conditions: [], actions: [NEW_ACTION.notify_users] };

/** Create a workflow, or edit a draft version. */
export default function WorkflowEditor() {
  const { id } = useParams();
  const trpc = useTRPC();
  const navigate = useNavigate();
  const invalidate = useInvalidateWorkflows();
  const options = useQuery(trpc.workflows.options.queryOptions());
  const existing = useQuery({ ...trpc.workflows.get.queryOptions({ id: id ?? "" }), enabled: !!id });
  const [form, setForm] = useState<WorkflowDefinitionInput | null>(id ? null : blank);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    if (id && existing.data && !form) {
      const w = existing.data.workflow;
      setForm({ name: w.name, description: w.description ?? undefined, trigger: w.trigger as WorkflowTrigger, conditions: w.conditions, actions: w.actions });
    }
  }, [id, existing.data, form]);

  const onSaved = async (res: { id: string }) => {
    await invalidate();
    navigate(`/workflows/${res.id}`);
  };
  const create = useMutation(trpc.workflows.create.mutationOptions({ onSuccess: onSaved }));
  const update = useMutation(trpc.workflows.update.mutationOptions({ onSuccess: onSaved }));
  const saving = create.isPending || update.isPending;

  if (existing.isError) return <ErrorNotice error={existing.error} />;
  if (!form || options.isPending) return <Spinner />;
  if (id && existing.data && existing.data.workflow.status !== "DRAFT") {
    return <ErrorNotice error={{ message: "Only drafts can be edited. Open the workflow and start a new version." }} />;
  }

  const trigger = triggerOf(form.trigger)!;
  const users = options.data?.users ?? [];
  const set = (patch: Partial<WorkflowDefinitionInput>) => setForm({ ...form, ...patch });
  const setCondition = (i: number, c: WorkflowCondition) => set({ conditions: form.conditions.map((x, j) => (j === i ? c : x)) });
  const setAction = (i: number, a: WorkflowAction) => set({ actions: form.actions.map((x, j) => (j === i ? a : x)) });
  const allowedActions = (Object.keys(WORKFLOW_ACTIONS) as WorkflowActionType[]).filter((t) => WORKFLOW_ACTIONS[t].records.includes(trigger.record));
  const placeholders = ["reference", ...Object.keys(trigger.fields)].map((k) => `{{${k}}}`).join(" ");

  const save = () => {
    const found = form.name.trim().length < 3 ? ["Give the workflow a name."] : validateWorkflowDefinition(form);
    setProblems(found);
    if (found.length) return;
    if (id) update.mutate({ id, ...form });
    else create.mutate(form);
  };

  return (
    <div className="space-y-6">
      <Link to={id ? `/workflows/${id}` : "/workflows"} className="inline-flex items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {id ? "Back to the workflow" : "Workflows"}
      </Link>

      <Panel>
        <PanelHeader title={id ? `Edit draft (version ${existing.data?.workflow.version})` : "New workflow"} description="Saved as a draft. It does nothing until it is submitted and approved by someone else." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Name" htmlFor="wf-name">
            <Input id="wf-name" value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Big loan leads go to the branch manager" />
          </Field>
          <Field label="When" htmlFor="wf-trigger" hint={trigger.description}>
            <Select
              id="wf-trigger"
              value={form.trigger}
              onChange={(e) => {
                const t = e.target.value as WorkflowTrigger;
                const record = triggerOf(t)!.record;
                // Conditions refer to the old trigger's fields, and some actions may not apply: start them over.
                set({ trigger: t, conditions: [], actions: form.actions.filter((a) => WORKFLOW_ACTIONS[a.type].records.includes(record)).concat(form.actions.length ? [] : [NEW_ACTION.notify_users]) });
              }}
            >
              {WORKFLOW_TRIGGER_CODES.map((t) => (
                <option key={t} value={t}>
                  {triggerLabel(t)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Description" htmlFor="wf-desc" hint="Optional: why this workflow exists.">
              <Textarea id="wf-desc" rows={2} maxLength={1000} value={form.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
            </Field>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Only if" description={form.conditions.length ? "All of these must be true." : "No conditions: it runs every time the event happens."} />
        <div className="space-y-3 p-5">
          {form.conditions.map((c, i) => (
            <ConditionRow key={i} condition={c} fields={trigger.fields} onChange={(n) => setCondition(i, n)} onRemove={() => set({ conditions: form.conditions.filter((_, j) => j !== i) })} />
          ))}
          {form.conditions.length < 10 && (
            <Button variant="secondary" size="sm" onClick={() => set({ conditions: [...form.conditions, { field: Object.keys(trigger.fields)[0]!, op: "eq", value: "" }] })}>
              <Plus className="size-4" aria-hidden /> Add a condition
            </Button>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Then" description={`Done in this order. In texts you can use ${placeholders}.`} />
        <div className="space-y-4 p-5">
          {form.actions.map((a, i) => (
            <div key={i} className="rounded-lg border border-line p-4">
              <div className="mb-3 flex items-center gap-3">
                <span className="text-sm font-semibold text-ink">{i + 1}.</span>
                <Select aria-label={`Action ${i + 1}`} value={a.type} onChange={(e) => setAction(i, NEW_ACTION[e.target.value as WorkflowActionType])} className="w-60">
                  {allowedActions.map((t) => (
                    <option key={t} value={t}>
                      {WORKFLOW_ACTIONS[t].label}
                    </option>
                  ))}
                </Select>
                <span className="hidden text-sm text-ink-muted md:inline">{WORKFLOW_ACTIONS[a.type].description}</span>
                {form.actions.length > 1 && (
                  <button onClick={() => set({ actions: form.actions.filter((_, j) => j !== i) })} className="ml-auto text-ink-muted hover:text-danger" aria-label={`Remove action ${i + 1}`}>
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
              <ActionFields idp={`a${i}`} action={a} users={users} onChange={(n) => setAction(i, n)} />
            </div>
          ))}
          {form.actions.length < 5 && (
            <Button variant="secondary" size="sm" onClick={() => set({ actions: [...form.actions, NEW_ACTION[allowedActions[0]!]] })}>
              <Plus className="size-4" aria-hidden /> Add an action
            </Button>
          )}
        </div>
      </Panel>

      {problems.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert">
          <ul className="list-disc space-y-1 pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <ErrorNotice error={create.error ?? update.error} />
      <div className="flex gap-3">
        <Button onClick={save} loading={saving}>
          Save draft
        </Button>
        <Button variant="secondary" onClick={() => navigate(id ? `/workflows/${id}` : "/workflows")}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ConditionRow({ condition: c, fields, onChange, onRemove }: { condition: WorkflowCondition; fields: Record<string, { label: string; type: FieldType; options?: readonly string[] }>; onChange: (c: WorkflowCondition) => void; onRemove: () => void }) {
  const field = fields[c.field];
  const ops = (Object.keys(CONDITION_OPERATORS) as ConditionOperator[]).filter((o) => field && (CONDITION_OPERATORS[o].types as readonly FieldType[]).includes(field.type));
  const needsValue = c.op !== "is_empty" && c.op !== "is_not_empty";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Field" value={c.field} onChange={(e) => onChange({ field: e.target.value, op: "eq", value: fields[e.target.value]?.type === "boolean" ? true : "" })} className="w-52">
        {Object.entries(fields).map(([k, f]) => (
          <option key={k} value={k}>
            {f.label}
          </option>
        ))}
      </Select>
      <Select aria-label="Comparison" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as ConditionOperator, value: e.target.value === "in" ? [] : field?.type === "boolean" ? true : "" })} className="w-40">
        {ops.map((o) => (
          <option key={o} value={o}>
            {CONDITION_OPERATORS[o].label}
          </option>
        ))}
      </Select>
      {needsValue && field && <ValueInput type={field.type} options={field.options} op={c.op} value={c.value} onChange={(value) => onChange({ ...c, value })} />}
      <button onClick={onRemove} className="text-ink-muted hover:text-danger" aria-label="Remove condition">
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}

function ValueInput({ type, options, op, value, onChange }: { type: FieldType; options?: readonly string[]; op: ConditionOperator; value: WorkflowCondition["value"]; onChange: (v: WorkflowCondition["value"]) => void }) {
  const label = (o: string) => o.charAt(0) + o.slice(1).toLowerCase().replace(/_/g, " ");
  if (op === "in" && options) {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <span className="flex flex-wrap gap-3">
        {options.map((o) => (
          <label key={o} className="inline-flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={chosen.includes(o)} onChange={() => onChange(chosen.includes(o) ? chosen.filter((x) => x !== o) : [...chosen, o])} /> {label(o)}
          </label>
        ))}
      </span>
    );
  }
  if (op === "in") {
    return <Input aria-label="Values" value={Array.isArray(value) ? value.join(", ") : ""} onChange={(e) => onChange(e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} placeholder="Comma-separated, e.g. Facebook, Radio" className="w-72" />;
  }
  if (type === "enum" && options) {
    return (
      <Select aria-label="Value" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} className="w-44">
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
      </Select>
    );
  }
  if (type === "boolean") {
    return (
      <Select aria-label="Value" value={value === false ? "no" : "yes"} onChange={(e) => onChange(e.target.value === "yes")} className="w-28">
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </Select>
    );
  }
  if (type === "number") return <Input aria-label="Value" type="number" value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} className="w-40" />;
  return <Input aria-label="Value" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} className="w-60" />;
}

function UserSelect({ value, users, onChange, label }: { value: string; users: { id: string; name: string }[]; onChange: (id: string) => void; label: string }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="w-64">
      <option value="">Choose a person…</option>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </Select>
  );
}

function ActionFields({ action: a, users, onChange, idp }: { action: WorkflowAction; users: { id: string; name: string }[]; onChange: (a: WorkflowAction) => void; idp: string }) {
  switch (a.type) {
    case "notify_users":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Who" htmlFor={`${idp}-n-who`}>
            <Select id={`${idp}-n-who`} value={a.recipients} onChange={(e) => onChange({ ...a, recipients: e.target.value as "record_owner" | "specific_users" })}>
              <option value="record_owner">The record's owner</option>
              <option value="specific_users">Specific people</option>
            </Select>
          </Field>
          {a.recipients === "specific_users" ? (
            <Field label="People" htmlFor={`${idp}-n-people`}>
              <div id={`${idp}-n-people`} className="max-h-36 overflow-y-auto rounded-lg border border-line p-2">
                {users.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 py-0.5 text-sm">
                    <input type="checkbox" checked={a.userIds.includes(u.id)} onChange={() => onChange({ ...a, userIds: a.userIds.includes(u.id) ? a.userIds.filter((x) => x !== u.id) : [...a.userIds, u.id] })} /> {u.name}
                  </label>
                ))}
              </div>
            </Field>
          ) : (
            <div />
          )}
          <Field label="Title" htmlFor={`${idp}-n-title`} hint="Also sent by SMS to people who chose SMS: keep customer details out of it.">
            <Input id={`${idp}-n-title`} maxLength={150} value={a.title} onChange={(e) => onChange({ ...a, title: e.target.value })} />
          </Field>
          <Field label="Message" htmlFor={`${idp}-n-body`}>
            <Textarea id={`${idp}-n-body`} rows={2} maxLength={1000} value={a.body} onChange={(e) => onChange({ ...a, body: e.target.value })} />
          </Field>
        </div>
      );
    case "create_task":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Task title" htmlFor={`${idp}-t-title`}>
            <Input id={`${idp}-t-title`} maxLength={200} value={a.title} onChange={(e) => onChange({ ...a, title: e.target.value })} />
          </Field>
          <Field label="For" htmlFor={`${idp}-t-for`}>
            <div className="flex flex-wrap gap-2">
              <Select id={`${idp}-t-for`} value={a.assignTo} onChange={(e) => onChange({ ...a, assignTo: e.target.value as "record_owner" | "specific_user" })} className="w-56">
                <option value="record_owner">The record's owner</option>
                <option value="specific_user">A specific person</option>
              </Select>
              {a.assignTo === "specific_user" && <UserSelect label="Person" value={a.userId ?? ""} users={users} onChange={(userId) => onChange({ ...a, userId: userId || undefined })} />}
            </div>
          </Field>
          <Field label="Due in (hours)" htmlFor={`${idp}-t-due`}>
            <Input id={`${idp}-t-due`} type="number" min={0} max={2160} value={a.dueInHours} onChange={(e) => onChange({ ...a, dueInHours: Number(e.target.value) })} className="w-28" />
          </Field>
          <Field label="Priority" htmlFor={`${idp}-t-pri`}>
            <Select id={`${idp}-t-pri`} value={a.priority} onChange={(e) => onChange({ ...a, priority: e.target.value as typeof a.priority })} className="w-40">
              {(["LOW", "NORMAL", "HIGH", "URGENT"] as const).map((p) => (
                <option key={p} value={p}>
                  {p.charAt(0) + p.slice(1).toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      );
    case "assign_owner":
      return (
        <Field label="Assign to" htmlFor={`${idp}-a-user`}>
          <UserSelect label="Assign to" value={a.userId} users={users} onChange={(userId) => onChange({ ...a, userId })} />
        </Field>
      );
    case "send_sms":
      return (
        <Field label="SMS text" htmlFor={`${idp}-s-body`} hint={`${a.body.length}/480 characters. Customers who opted out are skipped.`}>
          <Textarea id={`${idp}-s-body`} rows={3} maxLength={480} value={a.body} onChange={(e) => onChange({ ...a, body: e.target.value })} />
        </Field>
      );
  }
}
