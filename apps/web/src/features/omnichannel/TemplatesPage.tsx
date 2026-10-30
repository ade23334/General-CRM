import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { TEMPLATE_CATEGORY_LABELS, TEMPLATE_VARIABLES, type TemplateVariable } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select, Spinner, Table, Textarea } from "@/components/ui";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { formError, FormErrorNotice } from "@/features/settings/shared";
import { ChannelIcon, channelLabel, useInvalidateOmni, type TemplateItem } from "./shared";

type Category = keyof typeof TEMPLATE_CATEGORY_LABELS;
const categoryTone = (c: string) => (c === "MARKETING" ? "amber" : c === "REMINDER" ? "blue" : "neutral");

function TemplateModal({ template, onClose }: { template: TemplateItem | null; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateOmni();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [form, setForm] = useState({
    code: template?.code ?? "",
    name: template?.name ?? "",
    channel: (template?.channel ?? "SMS") as "SMS" | "WHATSAPP",
    category: (template?.category ?? "TRANSACTIONAL") as Category,
    body: template?.body ?? "",
    whatsappTemplateName: template?.whatsappTemplateName ?? "",
    whatsappLanguage: template?.whatsappLanguage ?? "en",
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const debouncedBody = useDebounced(form.body, 250);
  const preview = useQuery(trpc.omnichannel.inbox.templates.preview.queryOptions({ body: debouncedBody, channel: form.channel }));
  const opts = { onSuccess: () => (invalidate(), onClose()) };
  const create = useMutation(trpc.omnichannel.inbox.templates.create.mutationOptions(opts));
  const update = useMutation(trpc.omnichannel.inbox.templates.update.mutationOptions(opts));
  const err = formError(create.error ?? update.error);

  const insert = (v: string) => {
    const el = textRef.current;
    const token = `{{${v}}}`;
    if (!el) return set("body", form.body + token);
    const start = el.selectionStart ?? form.body.length;
    const end = el.selectionEnd ?? start;
    set("body", form.body.slice(0, start) + token + form.body.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const save = () => (template ? update.mutate({ id: template.id, ...form }) : create.mutate(form));

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={template ? "Edit template" : "New template"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={create.isPending || update.isPending}>
            {template ? "Save template" : "Create template"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormErrorNotice message={err.message} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required error={err.fields.name}>
            <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Payment reminder" />
          </Field>
          <Field label="Code" required error={err.fields.code} hint="Short unique code, e.g. PAYMENT_REMINDER">
            <Input value={form.code} onChange={(e) => set("code", e.target.value.toUpperCase())} />
          </Field>
          <Field label="Channel">
            <Select value={form.channel} onChange={(e) => set("channel", e.target.value as "SMS" | "WHATSAPP")}>
              <option value="SMS">SMS</option>
              <option value="WHATSAPP">WhatsApp</option>
            </Select>
          </Field>
          <Field label="Category" hint="Marketing templates are never sent to opted-out numbers.">
            <Select value={form.category} onChange={(e) => set("category", e.target.value as Category)}>
              {Object.entries(TEMPLATE_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {form.channel === "WHATSAPP" && (
          <div className="grid gap-4 rounded-lg bg-surface p-3 sm:grid-cols-[1fr_8rem]">
            <Field label="Meta-approved template name" required error={err.fields.whatsappTemplateName} hint="Exactly as approved in WhatsApp Manager. Variables are sent in the order they appear.">
              <Input value={form.whatsappTemplateName} onChange={(e) => set("whatsappTemplateName", e.target.value)} placeholder="payment_reminder" />
            </Field>
            <Field label="Language">
              <Input value={form.whatsappLanguage} onChange={(e) => set("whatsappLanguage", e.target.value)} placeholder="en" />
            </Field>
          </div>
        )}
        <Field label="Message" required error={err.fields.body}>
          <Textarea ref={textRef} value={form.body} onChange={(e) => set("body", e.target.value)} className="min-h-28" placeholder="Dear {{first_name}}, …" />
        </Field>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).map((v) => (
            <button key={v} type="button" onClick={() => insert(v)} title={TEMPLATE_VARIABLES[v]} className="rounded-md border border-line bg-white px-2 py-0.5 font-mono text-[11px] text-link hover:bg-brand-tint">
              {`{{${v}}}`}
            </button>
          ))}
        </div>
        <div className="rounded-lg border border-line bg-surface/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Preview with sample data</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{preview.data?.rendered || <span className="text-ink-muted">Start typing…</span>}</p>
          {preview.data && (
            <p className="mt-2 text-xs text-ink-muted">
              {preview.data.sms ? `${preview.data.sms.segments} SMS · ${preview.data.sms.characters} characters (${preview.data.sms.encoding})` : `${preview.data.characters} characters`}
              {preview.data.unknownVariables.length > 0 && <span className="text-danger"> · unknown: {preview.data.unknownVariables.join(", ")}</span>}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default function TemplatesPage() {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateOmni();
  const [editing, setEditing] = useState<TemplateItem | null | "new">(null);
  const templates = useQuery(trpc.omnichannel.inbox.templates.list.queryOptions({ includeInactive: true }));
  const setActive = useMutation(trpc.omnichannel.inbox.templates.setActive.mutationOptions({ onSuccess: () => invalidate() }));
  const manage = can("communications.manage");

  return (
    <Panel>
      <PanelHeader
        title="Message templates"
        description="Reusable messages with variables like {{first_name}}. Used in the inbox and bulk SMS."
        actions={
          manage && (
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> New template
            </Button>
          )
        }
      />
      {templates.isPending ? (
        <Spinner />
      ) : templates.isError ? (
        <ErrorNotice error={templates.error} className="m-5" />
      ) : templates.data.length === 0 ? (
        <EmptyState icon={<FileText className="size-8" />} title="No templates yet" description="Create templates for reminders, document requests and other common messages." />
      ) : (
        <Table head={["Template", "Channel", "Category", "Message", "Used", ""]} minWidth={860}>
          {templates.data.map((t) => (
            <tr key={t.id} className={t.isActive ? "" : "opacity-60"}>
              <td>
                <p className="font-medium text-ink">{t.name}</p>
                <p className="font-mono text-[11px] text-ink-muted">{t.code}</p>
              </td>
              <td>
                <span className="flex items-center gap-2">
                  <ChannelIcon channel={t.channel} /> {channelLabel(t.channel)}
                </span>
              </td>
              <td>
                <Badge tone={categoryTone(t.category)}>{TEMPLATE_CATEGORY_LABELS[t.category as Category]}</Badge>
                {!t.isActive && <Badge className="ml-1">Inactive</Badge>}
              </td>
              <td className="max-w-md">
                <p className="line-clamp-2 text-ink-muted">{t.body}</p>
                {t.segments && <p className="text-[11px] text-ink-muted">≈ {t.segments} SMS</p>}
              </td>
              <td className="text-ink-muted">{t.usageCount}</td>
              <td className="whitespace-nowrap text-right">
                {manage && (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setActive.mutate({ id: t.id, isActive: !t.isActive })}>
                      {t.isActive ? "Deactivate" : "Activate"}
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNotice error={setActive.error} className="m-5" />
      {editing && <TemplateModal template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}
