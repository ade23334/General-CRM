import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Eye, EyeOff, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { IDENTIFIER_TYPES, type IdentifierType } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Select } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { fieldErrors, formError } from "../shared";
import { identifierLabel, useInvalidateCustomers, type IdentifierRow } from "./common";

/** Reveal/hide identity numbers. Every reveal is audited (HIGH) on the server. */
export function useIdentifierReveal() {
  const trpc = useTRPC();
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const reveal = useMutation(trpc.customers.identifiers.reveal.mutationOptions());
  const toggle = (id: string) => {
    if (revealed[id]) {
      setRevealed(({ [id]: _, ...rest }) => rest);
      return;
    }
    reveal.mutate({ id }, { onSuccess: ({ value }) => setRevealed((r) => ({ ...r, [id]: value })) });
  };
  return { revealed, toggle, error: reveal.error, pendingId: reveal.isPending ? reveal.variables?.id : undefined };
}

export function RevealButton({ id, shown, onToggle }: { id: string; shown: boolean; onToggle: (id: string) => void }) {
  return (
    <button
      onClick={() => onToggle(id)}
      className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink"
      aria-label={shown ? "Hide number" : "Reveal number (logged)"}
      title={shown ? "Hide" : "Reveal (logged)"}
    >
      {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
    </button>
  );
}

export function IdentifiersPanel({ customerId, identifiers }: { customerId: string; identifiers: IdentifierRow[] }) {
  const trpc = useTRPC();
  const can = useCan();
  const invalidate = useInvalidateCustomers();
  const canIdentifiers = can("customers.identifiers");
  const [adding, setAdding] = useState(false);
  const { revealed, toggle, error: revealError } = useIdentifierReveal();
  const remove = useMutation(trpc.customers.identifiers.remove.mutationOptions({ onSuccess: () => invalidate() }));

  return (
    <Panel>
      <PanelHeader
        title="Identity numbers"
        description={canIdentifiers ? "Stored encrypted. Revealing a number is recorded in the audit log." : "Only the last four characters are shown."}
        actions={
          canIdentifiers && (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add
            </Button>
          )
        }
      />
      {identifiers.length === 0 ? (
        <EmptyState icon={<ShieldCheck className="size-6" />} title="No identity numbers" description="Add the customer's NRC, passport or PACRA number." />
      ) : (
        <ul className="divide-y divide-line">
          {identifiers.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="text-xs text-ink-muted">{identifierLabel[i.type]}</p>
                <p className="font-mono text-sm text-ink">{revealed[i.id] ?? i.masked}</p>
                <p className="text-xs text-ink-muted">
                  {i.verifiedAt ? `Verified ${formatDate(i.verifiedAt)}` : "Not verified"}
                  {i.expiresAt ? ` · expires ${formatDate(i.expiresAt)}` : ""}
                </p>
              </div>
              {canIdentifiers && (
                <div className="flex shrink-0 gap-1">
                  <RevealButton id={i.id} shown={!!revealed[i.id]} onToggle={toggle} />
                  <button
                    onClick={() => {
                      if (confirm(`Remove this ${identifierLabel[i.type]}? This is logged.`)) remove.mutate({ id: i.id });
                    }}
                    className="grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-red-50 hover:text-danger"
                    aria-label="Remove identity number"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {(revealError || remove.error) && <ErrorNotice error={formError(revealError ?? remove.error)} className="m-5" />}
      {adding && <AddIdentifierModal customerId={customerId} onClose={() => setAdding(false)} />}
    </Panel>
  );
}

function AddIdentifierModal({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateCustomers();
  const [type, setType] = useState<IdentifierType>("NATIONAL_ID");
  const [value, setValue] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const add = useMutation(
    trpc.customers.identifiers.add.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  const errors = fieldErrors(add.error);

  return (
    <Modal
      open
      onClose={onClose}
      title="Add identity number"
      description="Stored encrypted. Only the last four characters are shown afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={add.isPending} disabled={!value.trim()} onClick={() => add.mutate({ customerId, type, value, expiresAt: expiresAt || undefined })}>
            Add
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Type" htmlFor="id-type">
          <Select id="id-type" value={type} onChange={(e) => setType(e.target.value as IdentifierType)}>
            {IDENTIFIER_TYPES.map((t) => (
              <option key={t} value={t}>
                {identifierLabel[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Number" htmlFor="id-value" required error={errors.value} hint={type === "NATIONAL_ID" ? "e.g. 123456/10/1" : undefined}>
          <Input id="id-value" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Expiry date" htmlFor="id-expires" error={errors.expiresAt}>
          <Input id="id-expires" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        </Field>
        <ErrorNotice error={formError(add.error)} />
      </div>
    </Modal>
  );
}
