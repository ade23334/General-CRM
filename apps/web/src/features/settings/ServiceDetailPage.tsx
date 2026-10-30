import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Eye, FileCheck2, ListPlus, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import {
  conditionProblem,
  CONDITION_FIELD_TYPES,
  applicableRequirements,
  formDefinitionProblems,
  requirementDefinitionProblems,
  uniqueSlug,
  visibleFields,
  SERVICE_FIELD_PHASES,
  SERVICE_FIELD_TYPES,
  type Condition,
  type ServiceDetails,
  type ServiceField,
  type ServiceFieldPhase,
  type ServiceFieldType,
  type ServiceRequirement,
} from "@mfcrm/contracts";
import { Badge, Button, DetailList, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { humanize } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { CATEGORY_TONE, ServiceModal, serviceLimits } from "./ServicesSection";
import { ConfirmModal, formError } from "./shared";

const TYPE_LABEL: Record<ServiceFieldType, string> = {
  TEXT: "Text",
  LONG_TEXT: "Long text",
  NUMBER: "Number",
  MONEY: "Money",
  DATE: "Date",
  PHONE: "Phone",
  SELECT: "Dropdown",
  YES_NO: "Yes/No",
};
const PHASE_LABEL: Record<ServiceFieldPhase, string> = { CAPTURE: "Capture", NEEDS_ASSESSMENT: "Needs assessment" };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const conditionText = (cond: Condition, fields: ServiceField[]) => {
  const f = fields.find((x) => x.key === cond.field);
  const value = typeof cond.equals === "boolean" ? (cond.equals ? "Yes" : "No") : cond.equals;
  return `when ${f?.label ?? cond.field} is ${value}`;
};

/** Moves items[index] one place up/down among items that share the same group. */
function moveWithinGroup<T>(items: T[], index: number, dir: -1 | 1, group: (t: T) => string): T[] {
  const g = group(items[index]!);
  let j = index + dir;
  while (j >= 0 && j < items.length && group(items[j]!) !== g) j += dir;
  if (j < 0 || j >= items.length) return items;
  const next = [...items];
  [next[index], next[j]] = [next[j]!, next[index]!];
  return next;
}

// ---------------------------------------------------------------------------
// Condition picker ("Only show when…" / "Only applies when…")
// ---------------------------------------------------------------------------

function ConditionPicker({
  value,
  onChange,
  fields,
  selfKey,
  forPhase,
  label,
}: {
  value: Condition | undefined;
  onChange: (c: Condition | undefined) => void;
  fields: ServiceField[];
  selfKey?: string;
  forPhase?: ServiceFieldPhase;
  label: string;
}) {
  const candidates = fields.filter(
    (f) =>
      f.key !== selfKey &&
      CONDITION_FIELD_TYPES.includes(f.type) &&
      !f.showWhen &&
      (!forPhase || forPhase === "NEEDS_ASSESSMENT" || f.phase === "CAPTURE"),
  );
  const target = candidates.find((f) => f.key === value?.field);
  const problem = value ? conditionProblem(value, fields, forPhase, selfKey) : null;

  return (
    <fieldset className="space-y-3 rounded-lg border border-line p-3 sm:col-span-2">
      <legend className="px-1 text-sm font-medium text-ink">{label}</legend>
      {candidates.length === 0 ? (
        <p className="text-xs text-ink-muted">Add a Yes/No or Dropdown field first to make this conditional.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Depends on" htmlFor="cond-field">
            <Select
              id="cond-field"
              value={value?.field ?? ""}
              onChange={(e) => {
                const f = candidates.find((c) => c.key === e.target.value);
                if (!f) return onChange(undefined);
                onChange({ field: f.key, equals: f.type === "YES_NO" ? true : (f.options?.[0] ?? "") });
              }}
            >
              <option value="">Always</option>
              {candidates.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
          </Field>
          {target && (
            <Field label="Is" htmlFor="cond-value">
              {target.type === "YES_NO" ? (
                <Select id="cond-value" value={String(value?.equals)} onChange={(e) => onChange({ field: target.key, equals: e.target.value === "true" })}>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              ) : (
                <Select id="cond-value" value={String(value?.equals ?? "")} onChange={(e) => onChange({ field: target.key, equals: e.target.value })}>
                  {(target.options ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
      )}
      {problem && <p className="text-xs text-danger">This condition {problem}.</p>}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Field modal
// ---------------------------------------------------------------------------

function FieldModal({
  initial,
  isSaved,
  fields,
  takenKeys,
  defaultPhase,
  onSave,
  onClose,
}: {
  initial: ServiceField | null;
  /** The field already exists on the server: its key and type are locked. */
  isSaved: boolean;
  fields: ServiceField[];
  takenKeys: string[];
  defaultPhase: ServiceFieldPhase;
  onSave: (f: ServiceField) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ServiceField>(
    initial ?? { key: "", label: "", type: "TEXT", phase: defaultPhase, required: false },
  );
  const [optionsText, setOptionsText] = useState((initial?.options ?? []).join("\n"));
  const set = (patch: Partial<ServiceField>) => setDraft((d) => ({ ...d, ...patch }));
  const options = optionsText
    .split("\n")
    .map((o) => o.trim())
    .filter(Boolean);
  const dupOption = options.find((o, i) => options.indexOf(o) !== i);
  const typeLocked = isSaved && initial ? initial.type : null;
  const typeChoices = typeLocked
    ? SERVICE_FIELD_TYPES.filter((t) => t === typeLocked || (["TEXT", "LONG_TEXT"].includes(t) && ["TEXT", "LONG_TEXT"].includes(typeLocked)))
    : SERVICE_FIELD_TYPES;

  const others = fields.filter((f) => f.key !== initial?.key);
  const dependants = initial ? fields.filter((f) => f.showWhen?.field === initial.key) : [];
  const errors: string[] = [];
  if (!draft.label.trim()) errors.push("Give the field a label.");
  if (draft.type === "SELECT" && options.length === 0) errors.push("Add at least one dropdown option.");
  if (dupOption) errors.push(`The option "${dupOption}" is listed twice.`);
  if (draft.showWhen && conditionProblem(draft.showWhen, [...others, draft], draft.phase, draft.key || "__new__")) errors.push("Fix the condition.");
  if (dependants.length && (draft.showWhen || !CONDITION_FIELD_TYPES.includes(draft.type))) {
    errors.push(`Other fields depend on this one (${dependants.map((d) => d.label).join(", ")}); it must stay an unconditional Yes/No or Dropdown.`);
  }

  function save() {
    if (errors.length) return;
    const key = initial?.key || uniqueSlug(draft.label, takenKeys);
    const field: ServiceField = {
      key,
      label: draft.label.trim(),
      type: draft.type,
      phase: draft.phase,
      required: draft.required,
      ...(draft.helpText?.trim() ? { helpText: draft.helpText.trim() } : {}),
      ...(draft.type === "SELECT" ? { options } : {}),
      ...(draft.showWhen ? { showWhen: draft.showWhen } : {}),
    };
    onSave(field);
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={initial ? `Edit "${initial.label}"` : "Add a field"}
      description="Officers fill this in on the lead page when this service is selected."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={errors.length > 0}>
            {initial ? "Update field" : "Add field"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Label" htmlFor="ff-label" required className="sm:col-span-2" hint={isSaved ? `Key: ${initial?.key} (fixed)` : undefined}>
          <Input id="ff-label" value={draft.label} placeholder="e.g. Net monthly salary" onChange={(e) => set({ label: e.target.value })} />
        </Field>
        <Field
          label="Type"
          htmlFor="ff-type"
          hint={typeLocked ? "The type can't change once leads may hold values for this field." : undefined}
        >
          <Select id="ff-type" value={draft.type} onChange={(e) => set({ type: e.target.value as ServiceFieldType })}>
            {typeChoices.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Phase" htmlFor="ff-phase" hint="Where the field appears in the lead journey.">
          <Select id="ff-phase" value={draft.phase} onChange={(e) => set({ phase: e.target.value as ServiceFieldPhase })}>
            {SERVICE_FIELD_PHASES.map((p) => (
              <option key={p} value={p}>
                {PHASE_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
        {draft.type === "SELECT" && (
          <Field label="Dropdown options" htmlFor="ff-options" hint="One option per line." className="sm:col-span-2">
            <Textarea id="ff-options" className="min-h-24" value={optionsText} onChange={(e) => setOptionsText(e.target.value)} />
          </Field>
        )}
        <Field label="Help text" htmlFor="ff-help" hint="Optional hint shown under the field." className="sm:col-span-2">
          <Input id="ff-help" value={draft.helpText ?? ""} onChange={(e) => set({ helpText: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
          <input type="checkbox" className="size-4 accent-navy" checked={draft.required} onChange={(e) => set({ required: e.target.checked })} />
          Required before the lead can leave the {PHASE_LABEL[draft.phase]} phase
        </label>
        <ConditionPicker
          label="Only show when…"
          value={draft.showWhen}
          onChange={(c) => set({ showWhen: c })}
          fields={[...others, { ...draft, key: draft.key || "__new__" }]}
          selfKey={draft.key || "__new__"}
          forPhase={draft.phase}
        />
        {errors.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-danger sm:col-span-2">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Requirement modal
// ---------------------------------------------------------------------------

function RequirementModal({
  initial,
  isSaved,
  fields,
  takenIds,
  onSave,
  onClose,
}: {
  initial: ServiceRequirement | null;
  isSaved: boolean;
  fields: ServiceField[];
  takenIds: string[];
  onSave: (r: ServiceRequirement) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ServiceRequirement>(initial ?? { id: "", label: "", required: true });
  const set = (patch: Partial<ServiceRequirement>) => setDraft((d) => ({ ...d, ...patch }));
  const problem = draft.appliesWhen ? conditionProblem(draft.appliesWhen, fields) : null;
  const invalid = !draft.label.trim() || !!problem;

  function save() {
    if (invalid) return;
    onSave({
      id: initial?.id || uniqueSlug(draft.label, takenIds),
      label: draft.label.trim(),
      required: draft.required,
      ...(draft.appliesWhen ? { appliesWhen: draft.appliesWhen } : {}),
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Edit "${initial.label}"` : "Add a requirement"}
      description="A document or condition the officer ticks during Qualification."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={invalid}>
            {initial ? "Update requirement" : "Add requirement"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Requirement" htmlFor="rq-label" required className="sm:col-span-2" hint={isSaved ? `Id: ${initial?.id} (fixed)` : undefined}>
          <Input id="rq-label" value={draft.label} placeholder="e.g. 3 latest payslips" onChange={(e) => set({ label: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
          <input type="checkbox" className="size-4 accent-navy" checked={draft.required} onChange={(e) => set({ required: e.target.checked })} />
          Required before the lead can leave Qualification
        </label>
        <ConditionPicker label="Only applies when…" value={draft.appliesWhen} onChange={(c) => set({ appliesWhen: c })} fields={fields} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Officer preview
// ---------------------------------------------------------------------------

function PreviewInput({ field, value, onChange }: { field: ServiceField; value: ServiceDetails[string]; onChange: (v: ServiceDetails[string]) => void }) {
  const id = `pv-${field.key}`;
  switch (field.type) {
    case "SELECT":
      return (
        <Select id={id} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Choose…</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      );
    case "YES_NO":
      return (
        <Select id={id} value={value === true ? "true" : value === false ? "false" : ""} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "true")}>
          <option value="">Not answered</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </Select>
      );
    case "LONG_TEXT":
      return <Textarea id={id} className="min-h-16" disabled placeholder="Officer's answer" />;
    case "DATE":
      return <Input id={id} type="date" disabled />;
    case "MONEY":
      return <Input id={id} disabled placeholder="0.00" />;
    case "NUMBER":
      return <Input id={id} type="number" disabled />;
    case "PHONE":
      return <Input id={id} disabled placeholder="09…" />;
    default:
      return <Input id={id} disabled placeholder="Officer's answer" />;
  }
}

function Preview({ fields, requirements }: { fields: ServiceField[]; requirements: ServiceRequirement[] }) {
  const [values, setValues] = useState<ServiceDetails>({});
  const reqs = applicableRequirements(requirements, values);
  return (
    <Panel>
      <PanelHeader
        title="Officer preview"
        description="How the lead page looks for this service. Change the Yes/No and Dropdown answers to see conditional fields and requirements appear."
      />
      <div className="space-y-6 px-5 py-4">
        {SERVICE_FIELD_PHASES.map((phase) => {
          const shown = visibleFields(fields, values, phase);
          return (
            <section key={phase}>
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">{PHASE_LABEL[phase]}</h3>
              {shown.length === 0 ? (
                <p className="text-sm text-ink-muted">No service-specific fields.</p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {shown.map((f) => (
                    <Field key={f.key} label={f.label} htmlFor={`pv-${f.key}`} required={f.required} hint={f.helpText}>
                      <PreviewInput field={f} value={values[f.key] ?? null} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
                    </Field>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        <section>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Qualification · requirements</h3>
          {reqs.length === 0 ? (
            <p className="text-sm text-ink-muted">No requirements apply.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {reqs.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm text-ink">
                  <input type="checkbox" disabled className="size-4" aria-label={r.label} />
                  {r.label}
                  {r.required && <Badge tone="amber">Required</Badge>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

function SaveBar({ dirty, saving, onSave, onDiscard, error, problems }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void; error?: string; problems: string[] }) {
  if (!dirty && !error) return null;
  return (
    <div className="space-y-2 border-t border-line bg-surface/60 px-5 py-3">
      {error && <p className="text-sm text-danger">{error}</p>}
      {problems.map((p) => (
        <p key={p} className="text-sm text-danger">
          {p}
        </p>
      ))}
      {dirty && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-sm text-ink-muted">Unsaved changes</span>
          <Button variant="secondary" size="sm" onClick={onDiscard} disabled={saving}>
            Discard
          </Button>
          <Button size="sm" loading={saving} onClick={onSave} disabled={problems.length > 0}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

function RowActions({ onUp, onDown, onEdit, onRemove, label, canUp, canDown }: { onUp: () => void; onDown: () => void; onEdit: () => void; onRemove: () => void; label: string; canUp: boolean; canDown: boolean }) {
  const btn = "grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button className={btn} onClick={onUp} disabled={!canUp} aria-label={`Move ${label} up`}>
        <ArrowUp className="size-4" />
      </button>
      <button className={btn} onClick={onDown} disabled={!canDown} aria-label={`Move ${label} down`}>
        <ArrowDown className="size-4" />
      </button>
      <button className={btn} onClick={onEdit} aria-label={`Edit ${label}`}>
        <Pencil className="size-4" />
      </button>
      <button className={cn(btn, "hover:text-danger")} onClick={onRemove} aria-label={`Remove ${label}`}>
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}

export default function ServiceDetailPage() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const service = useQuery(trpc.settings.services.get.queryOptions({ id }));
  const data = service.data;

  const [fields, setFields] = useState<ServiceField[]>([]);
  const [reqs, setReqs] = useState<ServiceRequirement[]>([]);
  useEffect(() => {
    if (data) {
      setFields(data.formFields);
      setReqs(data.requirements);
    }
  }, [data]);

  const [editingDetails, setEditingDetails] = useState(false);
  const [fieldModal, setFieldModal] = useState<{ index: number | null; phase: ServiceFieldPhase } | null>(null);
  const [reqModal, setReqModal] = useState<{ index: number | null } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "field" | "req"; index: number } | null>(null);

  const onSaved = () => queryClient.invalidateQueries(trpc.settings.pathFilter());
  const saveForm = useMutation(trpc.settings.services.updateForm.mutationOptions({ onSuccess: onSaved }));
  const saveReqs = useMutation(trpc.settings.services.updateRequirements.mutationOptions({ onSuccess: onSaved }));

  const savedFieldKeys = useMemo(() => new Set(data?.formFields.map((f) => f.key)), [data]);
  const savedReqIds = useMemo(() => new Set(data?.requirements.map((r) => r.id)), [data]);
  const fieldsDirty = !!data && !same(fields, data.formFields);
  const reqsDirty = !!data && !same(reqs, data.requirements);
  const fieldProblems = formDefinitionProblems(fields);
  // Requirements are validated against the *saved* fields on the server; show problems against the draft too.
  const reqProblems = requirementDefinitionProblems(reqs, data?.formFields ?? []);
  const reqVsDraftFields = requirementDefinitionProblems(data?.requirements ?? [], fields).map((p) => `${p} — update the requirements after saving the fields.`);

  if (service.isPending) return <Spinner />;
  if (service.isError || !data) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorNotice error={service.error ?? { message: "Service not found." }} />
      </div>
    );
  }

  const takenKeys = [...fields.map((f) => f.key), ...data.retired.fields];
  const takenIds = [...reqs.map((r) => r.id), ...data.retired.requirements];
  const confirmTarget = confirm ? (confirm.kind === "field" ? fields[confirm.index] : reqs[confirm.index]) : null;
  const confirmIsSaved = confirm ? (confirm.kind === "field" ? savedFieldKeys.has((confirmTarget as ServiceField).key) : savedReqIds.has((confirmTarget as ServiceRequirement).id)) : false;
  const confirmBlockers =
    confirm?.kind === "field"
      ? [
          ...fields.filter((f) => f.showWhen?.field === (confirmTarget as ServiceField).key).map((f) => `field "${f.label}"`),
          ...reqs.filter((r) => r.appliesWhen?.field === (confirmTarget as ServiceField).key).map((r) => `requirement "${r.label}"`),
        ]
      : [];

  return (
    <div className="space-y-6">
      <BackLink />

      {/* Details */}
      <Panel>
        <PanelHeader
          title={data.name}
          description={data.description ?? undefined}
          actions={
            <Button variant="secondary" onClick={() => setEditingDetails(true)}>
              <Pencil className="size-4" /> Edit details
            </Button>
          }
        />
        <div className="px-5 py-4">
          <DetailList
            items={[
              { label: "Category", value: <Badge tone={CATEGORY_TONE[data.category]}>{humanize(data.category)}</Badge> },
              { label: "Code", value: <span className="font-mono">{data.code}</span> },
              { label: "Limits", value: serviceLimits(data) },
              { label: "Status", value: data.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge> },
              { label: "Used by", value: `${data.leadCount} lead${data.leadCount === 1 ? "" : "s"} · ${data.opportunityCount} opportunit${data.opportunityCount === 1 ? "y" : "ies"}` },
            ]}
          />
        </div>
      </Panel>

      <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <div className="min-w-0 space-y-6">
          {/* Form fields */}
          <Panel className="overflow-hidden">
            <PanelHeader
              title="Lead form fields"
              description="Extra questions officers answer on the lead page when this service is chosen. Required fields must be filled before the lead can leave their phase."
            />
            {SERVICE_FIELD_PHASES.map((phase) => {
              const rows = fields.map((f, index) => ({ f, index })).filter(({ f }) => f.phase === phase);
              return (
                <section key={phase} className="border-b border-line last:border-b-0">
                  <div className="flex items-center justify-between gap-3 bg-[#f6f8fb] px-5 py-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{PHASE_LABEL[phase]}</h3>
                    <Button variant="ghost" size="sm" onClick={() => setFieldModal({ index: null, phase })}>
                      <Plus className="size-4" /> Add field
                    </Button>
                  </div>
                  {rows.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-ink-muted">No fields in this phase.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {rows.map(({ f, index }, i) => (
                        <li key={f.key} className="flex items-start gap-3 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-ink">
                              {f.label}
                              {!savedFieldKeys.has(f.key) && (
                                <Badge tone="blue" className="ml-2">
                                  New
                                </Badge>
                              )}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                              <span>{TYPE_LABEL[f.type]}</span>
                              {f.type === "SELECT" && <span>· {(f.options ?? []).join(", ")}</span>}
                              {f.required ? <Badge tone="amber">Required</Badge> : <span>· Optional</span>}
                              {f.showWhen && <span className="italic">· {conditionText(f.showWhen, fields)}</span>}
                            </p>
                          </div>
                          <RowActions
                            label={f.label}
                            canUp={i > 0}
                            canDown={i < rows.length - 1}
                            onUp={() => setFields((all) => moveWithinGroup(all, index, -1, (x) => x.phase))}
                            onDown={() => setFields((all) => moveWithinGroup(all, index, 1, (x) => x.phase))}
                            onEdit={() => setFieldModal({ index, phase })}
                            onRemove={() => setConfirm({ kind: "field", index })}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
            <SaveBar
              dirty={fieldsDirty}
              saving={saveForm.isPending}
              error={formError(saveForm.error).message}
              problems={[...fieldProblems, ...reqVsDraftFields]}
              onDiscard={() => {
                setFields(data.formFields);
                saveForm.reset();
              }}
              onSave={() => saveForm.mutate({ id: data.id, formFields: fields })}
            />
          </Panel>

          {/* Requirements */}
          <Panel className="overflow-hidden">
            <PanelHeader
              title="Requirements"
              description="Documents and conditions the officer ticks during Qualification. Required ones must be ticked before the lead can move to Conversion."
              actions={
                <Button variant="secondary" onClick={() => setReqModal({ index: null })}>
                  <ListPlus className="size-4" /> Add requirement
                </Button>
              }
            />
            {reqs.length === 0 ? (
              <EmptyState icon={<FileCheck2 className="size-8" />} title="No requirements" description="Add the documents officers must collect for this service." />
            ) : (
              <ul className="divide-y divide-line">
                {reqs.map((r, i) => (
                  <li key={r.id} className="flex items-start gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink">
                        {r.label}
                        {!savedReqIds.has(r.id) && (
                          <Badge tone="blue" className="ml-2">
                            New
                          </Badge>
                        )}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                        {r.required ? <Badge tone="amber">Required</Badge> : <span>Optional</span>}
                        {r.appliesWhen && <span className="italic">· {conditionText(r.appliesWhen, data.formFields)}</span>}
                      </p>
                    </div>
                    <RowActions
                      label={r.label}
                      canUp={i > 0}
                      canDown={i < reqs.length - 1}
                      onUp={() => setReqs((all) => moveWithinGroup(all, i, -1, () => ""))}
                      onDown={() => setReqs((all) => moveWithinGroup(all, i, 1, () => ""))}
                      onEdit={() => setReqModal({ index: i })}
                      onRemove={() => setConfirm({ kind: "req", index: i })}
                    />
                  </li>
                ))}
              </ul>
            )}
            <SaveBar
              dirty={reqsDirty}
              saving={saveReqs.isPending}
              error={formError(saveReqs.error).message}
              problems={reqProblems}
              onDiscard={() => {
                setReqs(data.requirements);
                saveReqs.reset();
              }}
              onSave={() => saveReqs.mutate({ id: data.id, requirements: reqs })}
            />
            {fieldsDirty && reqs.some((r) => r.appliesWhen) && (
              <p className="flex items-center gap-2 border-t border-line px-5 py-2.5 text-xs text-ink-muted">
                <TriangleAlert className="size-3.5 shrink-0" /> Requirement conditions use the saved fields. Save field changes first.
              </p>
            )}
          </Panel>
        </div>

        <div className="min-w-0">
          <div className="2xl:sticky 2xl:top-24">
            <p className="mb-2 flex items-center gap-1.5 text-sm text-ink-muted">
              <Eye className="size-4" /> Preview reflects unsaved changes
            </p>
            <Preview fields={fields} requirements={reqs} />
          </div>
        </div>
      </div>

      {editingDetails && <ServiceModal service={data} onClose={() => setEditingDetails(false)} />}

      {fieldModal && (
        <FieldModal
          initial={fieldModal.index === null ? null : fields[fieldModal.index]!}
          isSaved={fieldModal.index !== null && savedFieldKeys.has(fields[fieldModal.index]!.key)}
          fields={fields}
          takenKeys={takenKeys}
          defaultPhase={fieldModal.phase}
          onClose={() => setFieldModal(null)}
          onSave={(f) => {
            setFields((all) => (fieldModal.index === null ? [...all, f] : all.map((x, i) => (i === fieldModal.index ? f : x))));
            setFieldModal(null);
          }}
        />
      )}

      {reqModal && (
        <RequirementModal
          initial={reqModal.index === null ? null : reqs[reqModal.index]!}
          isSaved={reqModal.index !== null && savedReqIds.has(reqs[reqModal.index]!.id)}
          fields={data.formFields}
          takenIds={takenIds}
          onClose={() => setReqModal(null)}
          onSave={(r) => {
            setReqs((all) => (reqModal.index === null ? [...all, r] : all.map((x, i) => (i === reqModal.index ? r : x))));
            setReqModal(null);
          }}
        />
      )}

      <ConfirmModal
        open={!!confirm && !!confirmTarget}
        title={`Remove "${confirmTarget?.label ?? ""}"?`}
        danger
        confirmLabel="Remove"
        error={confirmBlockers.length ? `Can't remove: ${confirmBlockers.join(", ")} depend${confirmBlockers.length === 1 ? "s" : ""} on it. Change those first.` : undefined}
        description={
          confirmIsSaved
            ? "Values or ticks already recorded on leads are kept but no longer shown. The removed item's key can't be reused. The change takes effect when you save."
            : "This item hasn't been saved yet."
        }
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm || confirmBlockers.length) return;
          if (confirm.kind === "field") setFields((all) => all.filter((_, i) => i !== confirm.index));
          else setReqs((all) => all.filter((_, i) => i !== confirm.index));
          setConfirm(null);
        }}
      />
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/settings/services" className="inline-flex items-center gap-1.5 text-sm text-link hover:text-navy">
      <ArrowLeft className="size-4" /> All services
    </Link>
  );
}
