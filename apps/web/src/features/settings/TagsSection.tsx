import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Tag as TagIcon, Trash2 } from "lucide-react";
import { Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Spinner, Table } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { ConfirmModal, FormErrorNotice, formError } from "./shared";

interface TagRow {
  id: string;
  name: string;
  color: string | null;
  customerCount: number;
}

const DEFAULT_COLOR = "#356998";

function TagModal({ tag, onClose }: { tag: TagRow | "new"; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const editing = tag !== "new" ? tag : null;
  const [form, setForm] = useState({ name: editing?.name ?? "", color: editing?.color ?? "" });
  const onSuccess = async () => {
    await queryClient.invalidateQueries(trpc.settings.pathFilter());
    onClose();
  };
  const create = useMutation(trpc.settings.tags.create.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.settings.tags.update.mutationOptions({ onSuccess }));
  const mutation = editing ? update : create;
  const err = formError(mutation.error);
  const submit = () => (editing ? update.mutate({ id: editing.id, ...form }) : create.mutate(form));

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? `Edit tag` : "New tag"}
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
        <Field label="Name" htmlFor="t-name" required error={err.fields.name}>
          <Input id="t-name" value={form.name} maxLength={40} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Colour" htmlFor="t-color" error={err.fields.color} hint="Optional">
          <div className="flex items-center gap-2">
            <input
              id="t-color"
              type="color"
              value={form.color || DEFAULT_COLOR}
              onChange={(e) => setForm({ ...form, color: e.target.value })}
              className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-white p-1"
            />
            {form.color && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setForm({ ...form, color: "" })}>
                No colour
              </Button>
            )}
          </div>
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function TagsSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const tags = useQuery(trpc.settings.tags.list.queryOptions());
  const [editing, setEditing] = useState<TagRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<TagRow | null>(null);
  const remove = useMutation(
    trpc.settings.tags.delete.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.settings.pathFilter());
        setDeleting(null);
      },
    }),
  );

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Customer tags"
        description="Labels for grouping customers, e.g. VIP or Market trader."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> New tag
          </Button>
        }
      />
      {tags.isPending ? (
        <Spinner />
      ) : tags.isError ? (
        <div className="p-5">
          <ErrorNotice error={tags.error} />
        </div>
      ) : tags.data.length === 0 ? (
        <EmptyState icon={<TagIcon className="size-8" />} title="No tags yet" />
      ) : (
        <Table head={["Tag", "Customers", ""]} minWidth={480}>
          {tags.data.map((t) => (
            <tr key={t.id} className="hover:bg-surface/60">
              <td>
                <span className="inline-flex items-center gap-2 font-medium text-ink">
                  <span className="size-3 rounded-full ring-1 ring-line" style={{ backgroundColor: t.color ?? "transparent" }} aria-hidden />
                  {t.name}
                </span>
              </td>
              <td className="tabular-nums">{t.customerCount}</td>
              <td className="whitespace-nowrap text-right">
                <Button variant="ghost" size="sm" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>
                  <Pencil className="size-4" /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={t.customerCount > 0}
                  title={t.customerCount > 0 ? "In use: rename it instead" : undefined}
                  onClick={() => setDeleting(t)}
                  aria-label={`Delete ${t.name}`}
                >
                  <Trash2 className="size-4" /> Delete
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {editing !== null && <TagModal tag={editing} onClose={() => setEditing(null)} />}
      <ConfirmModal
        open={deleting !== null}
        title={`Delete "${deleting?.name}"?`}
        description="The tag isn't on any customers, so nothing else changes."
        confirmLabel="Delete tag"
        danger
        loading={remove.isPending}
        error={formError(remove.error).message}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id })}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
      />
    </Panel>
  );
}
