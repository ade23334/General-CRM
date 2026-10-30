import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Signpost } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Spinner, Table, Textarea } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

interface SourceRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
}

function SourceModal({ source, onClose }: { source: SourceRow | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = source !== "new" ? source : null;
  const [form, setForm] = useState({ code: editing?.code ?? "", name: editing?.name ?? "", description: editing?.description ?? "" });
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.settings.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.settings.leadSources.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.settings.leadSources.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);
  const submit = () => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form));

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "New lead source"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {editing ? "Save" : "Create"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Name" htmlFor="s-name" required error={err.fields.name}>
          <Input id="s-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Code" htmlFor="s-code" required error={err.fields.code} hint="e.g. RADIO_AD">
          <Input id="s-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </Field>
        <Field label="Description" htmlFor="s-desc" error={err.fields.description} className="sm:col-span-2">
          <Textarea id="s-desc" value={form.description} className="min-h-16" onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function LeadSourcesSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const sources = useQuery(trpc.settings.leadSources.list.queryOptions());
  const [editing, setEditing] = useState<SourceRow | "new" | null>(null);
  const setActive = useMutation(
    trpc.settings.leadSources.setActive.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.settings.pathFilter()),
    }),
  );

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Lead sources"
        description="Where leads come from. Deactivate a source to stop offering it; existing leads keep it."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New source
          </Button>
        }
      />
      {setActive.error && (
        <div className="px-5 pt-4">
          <ErrorNotice error={setActive.error} />
        </div>
      )}
      {sources.isPending ? (
        <Spinner />
      ) : sources.isError ? (
        <div className="p-5">
          <ErrorNotice error={sources.error} />
        </div>
      ) : sources.data.length === 0 ? (
        <EmptyState icon={<Signpost className="size-8" />} title="No lead sources yet" />
      ) : (
        <Table head={["Source", "Leads", "Status", ""]} minWidth={560}>
          {sources.data.map((s) => (
            <tr key={s.id} className="hover:bg-surface/60">
              <td>
                <p className="font-medium text-ink">{s.name}</p>
                <p className="font-mono text-xs text-ink-muted">{s.code}</p>
                {s.description && <p className="mt-0.5 text-xs text-ink-muted">{s.description}</p>}
              </td>
              <td className="tabular-nums">{s.leadCount}</td>
              <td>{s.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <Button variant="ghost" size="sm" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                  <Pencil className="size-4" /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={setActive.isPending && setActive.variables?.id === s.id}
                  onClick={() => setActive.mutate({ id: s.id, isActive: !s.isActive })}
                >
                  {s.isActive ? "Deactivate" : "Activate"}
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {editing !== null && <SourceModal source={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}
