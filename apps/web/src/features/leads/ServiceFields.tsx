// Renders a service's own lead form fields (configured in Settings → Services).
// Visibility and validation use the shared helpers in @mfcrm/contracts, the same ones the API enforces.
import type { ReactNode } from "react";
import {
  validateFieldValue,
  visibleFields,
  type ServiceDetails,
  type ServiceField,
  type ServiceFieldPhase,
} from "@mfcrm/contracts";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type Value = ServiceDetails[string];

function FieldInput({ field, value, onChange, id }: { field: ServiceField; value: Value | undefined; onChange: (v: Value) => void; id: string }) {
  const text = value === null || value === undefined ? "" : String(value);
  switch (field.type) {
    case "LONG_TEXT":
      return <Textarea id={id} value={text} onChange={(e) => onChange(e.target.value)} className="min-h-20" />;
    case "NUMBER":
      return (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          value={text}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
      );
    case "MONEY":
      return <Input id={id} inputMode="decimal" placeholder="0.00" value={text} onChange={(e) => onChange(e.target.value)} />;
    case "DATE":
      return <Input id={id} type="date" value={text} onChange={(e) => onChange(e.target.value)} />;
    case "PHONE":
      return <Input id={id} type="tel" value={text} onChange={(e) => onChange(e.target.value)} autoComplete="off" />;
    case "SELECT":
      return (
        <Select id={id} value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {/* Keep showing a saved value that's since been removed from the options. */}
          {text && !(field.options ?? []).includes(text) && <option value={text}>{text} (no longer an option)</option>}
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      );
    case "YES_NO":
      return (
        <div id={id} role="radiogroup" className="flex gap-2">
          {[
            { v: true, label: "Yes" },
            { v: false, label: "No" },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              role="radio"
              aria-checked={value === opt.v}
              onClick={() => onChange(value === opt.v ? null : opt.v)}
              className={cn(
                "h-10 min-w-16 rounded-lg border px-4 text-sm font-medium transition-colors",
                value === opt.v ? "border-navy bg-brand-tint text-navy" : "border-line bg-white text-ink-muted hover:bg-surface",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    default:
      return <Input id={id} value={text} onChange={(e) => onChange(e.target.value)} autoComplete="off" />;
  }
}

/** The visible fields of one phase, laid out in the section grid. Conditional fields appear as the officer answers. */
export function ServiceFieldsGroup({
  fields,
  details,
  phase,
  onChange,
  serverErrors = {},
  currency = "ZMW",
  idPrefix = "svc",
}: {
  fields: ServiceField[];
  details: ServiceDetails;
  phase: ServiceFieldPhase;
  onChange: (key: string, value: Value) => void;
  serverErrors?: Record<string, string>;
  currency?: string;
  idPrefix?: string;
}) {
  const shown = visibleFields(fields, details, phase);
  if (shown.length === 0) return null;
  return (
    <>
      {shown.map((field) => {
        const id = `${idPrefix}-${field.key}`;
        const value = details[field.key];
        const error = validateFieldValue(field, typeof value === "string" ? value.trim() : value) ?? serverErrors[field.key];
        const hint = field.helpText ?? (field.type === "MONEY" ? `Amount in ${currency}` : undefined);
        return (
          <Field
            key={field.key}
            label={field.label}
            htmlFor={id}
            required={field.required}
            error={error ?? undefined}
            hint={hint}
            className={field.type === "LONG_TEXT" ? "sm:col-span-2" : undefined}
          >
            <FieldInput field={field} value={value} onChange={(v) => onChange(field.key, v)} id={id} />
          </Field>
        );
      })}
    </>
  );
}

/** Values to send for a phase: only the fields currently visible, so hidden answers stay untouched on the server. */
export function phaseDetails(fields: ServiceField[], details: ServiceDetails, phase: ServiceFieldPhase): ServiceDetails {
  const out: ServiceDetails = {};
  for (const f of visibleFields(fields, details, phase)) {
    const v = details[f.key];
    out[f.key] = v === undefined ? null : typeof v === "string" ? v.trim() : v;
  }
  return out;
}

/** True when any visible field of the phase has a client-side validation error. */
export function hasFieldErrors(fields: ServiceField[], details: ServiceDetails, phase: ServiceFieldPhase) {
  return visibleFields(fields, details, phase).some((f) => {
    const v = details[f.key];
    return !!validateFieldValue(f, typeof v === "string" ? v.trim() : v);
  });
}

export function formatServiceValue(field: ServiceField, value: Value | undefined, currency = "ZMW"): ReactNode {
  if (value === null || value === undefined || value === "") return null;
  switch (field.type) {
    case "YES_NO":
      return value ? "Yes" : "No";
    case "MONEY":
      return formatMoney(String(value), currency);
    case "DATE":
      return formatDate(String(value));
    case "NUMBER":
      return Number(value).toLocaleString("en-ZM");
    case "LONG_TEXT":
      return <span className="whitespace-pre-wrap">{String(value)}</span>;
    case "PHONE":
      return (
        <a href={`tel:${value}`} className="text-link hover:underline">
          {String(value)}
        </a>
      );
    default:
      return String(value);
  }
}

/** DetailList items for a phase's visible service fields. */
export function serviceSummaryItems(fields: ServiceField[], details: ServiceDetails, phase: ServiceFieldPhase, currency = "ZMW") {
  return visibleFields(fields, details, phase).map((f) => ({ label: f.label, value: formatServiceValue(f, details[f.key], currency) }));
}

/** Labels of answers that would be hidden by switching from one service's fields to another's. */
export function answersHiddenBySwitch(oldFields: ServiceField[], newFields: ServiceField[], details: ServiceDetails) {
  const newKeys = new Set(newFields.map((f) => f.key));
  return oldFields.filter((f) => !newKeys.has(f.key) && details[f.key] !== undefined && details[f.key] !== null && details[f.key] !== "").map((f) => f.label);
}
