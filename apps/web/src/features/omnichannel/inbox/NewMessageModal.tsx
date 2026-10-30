import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeMsisdn } from "@mfcrm/contracts";
import { Field, Input, Modal, Select } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { Composer } from "./Thread";
import ContactPicker, { type PickedContact } from "./ContactPicker";

/** Start a conversation with a customer, lead or any phone number. */
export default function NewMessageModal({ onClose, onCreated }: { onClose: () => void; onCreated: (conversationId: string) => void }) {
  const trpc = useTRPC();
  const [mode, setMode] = useState<"contact" | "number">("contact");
  const [contact, setContact] = useState<PickedContact | null>(null);
  const [number, setNumber] = useState("");
  const [channel, setChannel] = useState<"SMS" | "WHATSAPP">("SMS");
  const contactInfo = useQuery({
    ...trpc.omnichannel.inbox.contactMessages.queryOptions(contact?.kind === "customer" ? { customerId: contact.id } : { leadId: contact?.id ?? "" }),
    enabled: !!contact,
  });
  const to = mode === "contact" ? (contactInfo.data?.phone ?? "") : number;
  const valid = !!normalizeMsisdn(to);

  return (
    <Modal open onClose={onClose} title="New message" size="lg">
      <div className="space-y-4">
        <div className="flex gap-2 text-sm">
          {(["contact", "number"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-full px-3 py-1 ${mode === m ? "bg-navy text-white" : "bg-surface text-ink-muted hover:text-ink"}`}
            >
              {m === "contact" ? "Customer or lead" : "Phone number"}
            </button>
          ))}
        </div>
        {mode === "contact" ? (
          contact ? (
            <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
              <span>
                <span className="font-medium text-ink">{contact.name}</span>{" "}
                <span className="text-ink-muted">· {contactInfo.data?.phone ? `+${contactInfo.data.phone}` : contactInfo.isPending ? "…" : "no phone on file"}</span>
              </span>
              <button onClick={() => setContact(null)} className="text-xs font-medium text-link hover:underline">
                Change
              </button>
            </div>
          ) : (
            <ContactPicker autoFocus onPick={setContact} />
          )
        ) : (
          <Field label="Phone number" hint="Zambian numbers like 0971234567 or +260971234567">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="0971234567" inputMode="tel" />
          </Field>
        )}
        <Field label="Channel">
          <Select value={channel} onChange={(e) => setChannel(e.target.value as "SMS" | "WHATSAPP")} className="w-48">
            <option value="SMS">SMS</option>
            <option value="WHATSAPP">WhatsApp</option>
          </Select>
        </Field>
      </div>
      {valid ? (
        <div className="-mx-5 mt-4">
          <Composer
            key={`${channel}-${to}`}
            newTarget={{
              channel,
              to,
              customerId: contact?.kind === "customer" ? contact.id : undefined,
              leadId: contact?.kind === "lead" ? contact.id : undefined,
              optedOut: contactInfo.data?.optedOut[channel],
            }}
            onSent={(id) => {
              onCreated(id);
              onClose();
            }}
          />
        </div>
      ) : (
        <p className="mt-4 text-sm text-ink-muted">{mode === "contact" && contact && !contactInfo.isPending ? "This contact has no phone number on file." : "Choose who to message."}</p>
      )}
    </Modal>
  );
}
