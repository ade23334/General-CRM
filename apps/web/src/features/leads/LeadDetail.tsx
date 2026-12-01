import { useState, type FormEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Megaphone, RotateCcw, UserCheck, UserX, XCircle } from "lucide-react";
import { LEAD_JOURNEY_PHASE_INFO, type LeadJourneyPhase } from "@mfcrm/contracts";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, PageHeader, Panel, PanelHeader, Select, Spinner, Textarea } from "@/components/ui";
import { formatDate, formatDateTime, humanize } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { fieldErrors, formError, leadStatusTone, OpportunitiesPanel, temperatureTone } from "../customers/shared";
import ActivityTimeline from "@/features/tasks/activities/ActivityTimeline";
import TasksPanel from "@/features/tasks/TasksPanel";
import ConversationPanel from "@/features/omnichannel/ConversationPanel";
import DocumentsPanel from "@/features/documents/DocumentsPanel";
import { JourneySections, JourneyStepper } from "./JourneySections";
import { LookupTextSelect } from "./lookups";

export default function LeadDetail() {
  const { id = "" } = useParams();
  const trpc = useTRPC();
  const can = useCan();
  const lead = useQuery(trpc.leads.get.queryOptions({ id }));
  const [modal, setModal] = useState<null | "assign" | "LOST" | "DISQUALIFIED" | "reopen">(null);
  const location = useLocation();
  const autoLinked = (location.state as { campaignAutoLinked?: { id: string; name: string; receivedAt: string | Date } } | null)?.campaignAutoLinked;

  if (lead.isPending) return <Spinner />;
  if (lead.isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackLink />
        <ErrorNotice error={lead.error} className="mt-4" />
      </div>
    );
  }

  const l = lead.data;
  const canManage = can("leads.manage");
  const closedOut = l.status === "DISQUALIFIED" || l.status === "LOST";
  const open = l.status !== "CONVERTED" && !closedOut;
  const phase = LEAD_JOURNEY_PHASE_INFO[l.journeyPhase as LeadJourneyPhase];

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        back={<BackLink />}
        title={l.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{l.reference}</span>
            <Badge tone={leadStatusTone[l.status]}>{humanize(l.status)}</Badge>
            {open && <Badge tone="blue">Phase: {phase.label}</Badge>}
            <Badge tone={temperatureTone[l.temperature]}>{humanize(l.temperature)}</Badge>
            <span className="text-sm">
              · {l.branch.name} · Owner: {l.owner?.name ?? "Unassigned"}
            </span>
            {l.campaign && (
              <Link to={`/campaigns/${l.campaign.id}`} className="inline-flex items-center gap-1 text-sm text-link hover:underline">
                <Megaphone className="size-3.5" aria-hidden /> {l.campaign.name}
              </Link>
            )}
          </span>
        }
        actions={
          canManage && (
            <>
              {l.status !== "CONVERTED" && (
                <Button variant="secondary" onClick={() => setModal("assign")}>
                  <UserCheck className="size-4" aria-hidden /> Assign
                </Button>
              )}
              {open && (
                <>
                  <Button variant="secondary" onClick={() => setModal("LOST")}>
                    <XCircle className="size-4" aria-hidden /> Mark lost
                  </Button>
                  <Button variant="secondary" onClick={() => setModal("DISQUALIFIED")}>
                    <UserX className="size-4" aria-hidden /> Disqualify
                  </Button>
                </>
              )}
              {closedOut && (
                <Button variant="secondary" onClick={() => setModal("reopen")}>
                  <RotateCcw className="size-4" aria-hidden /> Reopen
                </Button>
              )}
            </>
          )
        }
      />

      {autoLinked && l.campaign?.id === autoLinked.id && (
        <div className="mb-6 flex items-start gap-2 rounded-xl border border-[#cfdcec] bg-brand-tint px-4 py-3 text-sm text-navy">
          <Megaphone className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Linked to campaign{" "}
            <Link to={`/campaigns/${autoLinked.id}`} className="font-semibold underline">
              {autoLinked.name}
            </Link>{" "}
            because they received its SMS on {formatDate(autoLinked.receivedAt)}. Change it in the Capture section if that&apos;s wrong.
          </span>
        </div>
      )}
      {l.convertedCustomer && (
        <div className="mb-6 rounded-xl border border-[#c6e7d8] bg-[#e3f4ed] px-4 py-3 text-sm text-ink">
          Converted on {formatDate(l.convertedAt)} to customer{" "}
          <Link to={`/customers/${l.convertedCustomer.id}`} className="font-medium text-link hover:underline">
            {l.convertedCustomer.reference}
          </Link>
          .
        </div>
      )}
      {closedOut && (
        <div className="mb-6 rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink">
          <span className="font-medium">{l.status === "LOST" ? "Lost" : "Disqualified"}:</span> {l.lostReason ?? l.disqualificationReason}
          <span className="text-ink-muted"> · stopped in {phase.label}</span>
        </div>
      )}

      <div className="mb-6">
        <JourneyStepper journey={l.journey} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <JourneySections lead={l} canManage={canManage} />

        <div className="space-y-6">
          <TasksPanel leadId={l.id} />
          <ActivityTimeline leadId={l.id} />
          <ConversationPanel leadId={l.id} compact />
          <DocumentsPanel owner={{ kind: "lead", id: l.id, name: l.name }} description="Application documents collected before the lead becomes a customer." />
          <NotesPanel leadId={l.id} notes={l.noteHistory} canAdd={canManage} />
          <OpportunitiesPanel leadId={l.id} />
          <Panel>
            <PanelHeader title="Assignment history" />
            {l.assignments.length === 0 ? (
              <EmptyState title="Never assigned" />
            ) : (
              <ol className="divide-y divide-line">
                {l.assignments.map((a) => (
                  <li key={a.id} className="px-5 py-3 text-sm">
                    <p className="font-medium text-ink">
                      {a.assignedTo?.name ?? "Unknown user"}
                      {!a.endedAt && (
                        <Badge tone="green" className="ml-2">
                          Current
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {formatDateTime(a.assignedAt)} by {a.assignedBy}
                      {a.reason ? ` · ${a.reason}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <p className="px-1 text-xs text-ink-muted">
            Created {formatDateTime(l.createdAt)}
            {l.createdBy ? ` by ${l.createdBy.name}` : ""} · source {l.source?.name ?? "not recorded"}
          </p>
        </div>
      </div>

      {modal === "assign" && <AssignModal leadId={l.id} currentOwnerId={l.owner?.id} onClose={() => setModal(null)} />}
      {(modal === "LOST" || modal === "DISQUALIFIED") && <CloseModal leadId={l.id} outcome={modal} onClose={() => setModal(null)} />}
      {modal === "reopen" && <ReopenModal leadId={l.id} phaseLabel={phase.label} onClose={() => setModal(null)} />}
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/leads" className="inline-flex items-center gap-1 text-sm text-link hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Leads
    </Link>
  );
}

function useInvalidateLeads() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(trpc.leads.pathFilter());
}

function NotesPanel({
  leadId,
  notes,
  canAdd,
}: {
  leadId: string;
  notes: { id: string; body: string; createdAt: Date; author: { id: string; name: string } | null }[];
  canAdd: boolean;
}) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLeads();
  const [body, setBody] = useState("");
  const add = useMutation(
    trpc.leads.addNote.mutationOptions({
      onSuccess: async () => {
        setBody("");
        await invalidate();
      },
    }),
  );

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (body.trim()) add.mutate({ id: leadId, body });
  }

  return (
    <Panel>
      <PanelHeader title="Notes" description="Calls, visits and anything the next person should know." />
      {canAdd && (
        <form onSubmit={onSubmit} className="space-y-2 border-b border-line p-5">
          <Textarea aria-label="New note" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a note…" className="min-h-20" />
          <ErrorNotice error={formError(add.error)} />
          <div className="flex justify-end">
            <Button type="submit" size="sm" loading={add.isPending} disabled={!body.trim()}>
              Add note
            </Button>
          </div>
        </form>
      )}
      {notes.length === 0 ? (
        <EmptyState title="No notes yet" />
      ) : (
        <ol className="max-h-[480px] divide-y divide-line overflow-y-auto">
          {notes.map((n) => (
            <li key={n.id} className="px-5 py-4">
              <p className="whitespace-pre-wrap text-sm text-ink">{n.body}</p>
              <p className="mt-1 text-xs text-ink-muted">
                {n.author?.name ?? "Unknown user"} · {formatDateTime(n.createdAt)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function AssignModal({ leadId, currentOwnerId, onClose }: { leadId: string; currentOwnerId?: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLeads();
  const users = useQuery(trpc.users.options.queryOptions());
  const [ownerId, setOwnerId] = useState(currentOwnerId ?? "");
  const [reason, setReason] = useState("");
  const assign = useMutation(
    trpc.leads.assign.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Assign lead"
      description="The new owner becomes responsible for following up."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={assign.isPending} disabled={!ownerId || ownerId === currentOwnerId} onClick={() => assign.mutate({ id: leadId, ownerId, reason })}>
            Assign
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="New owner" htmlFor="assign-owner" required>
          <Select id="assign-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="" disabled>
              Choose a user…
            </option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reason" htmlFor="assign-reason" hint="Optional, e.g. covering leave">
          <Input id="assign-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNotice error={formError(assign.error)} />
      </div>
    </Modal>
  );
}

function CloseModal({ leadId, outcome, onClose }: { leadId: string; outcome: "LOST" | "DISQUALIFIED"; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLeads();
  const [reason, setReason] = useState("");
  const close = useMutation(
    trpc.leads.close.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  const lost = outcome === "LOST";

  return (
    <Modal
      open
      onClose={onClose}
      title={lost ? "Mark lead as lost" : "Disqualify lead"}
      description={
        lost
          ? "The prospect is no longer interested or can't be reached. You can reopen the lead later."
          : "The prospect doesn't meet our criteria. You can reopen the lead later."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={close.isPending} disabled={reason.trim().length < 3} onClick={() => close.mutate({ id: leadId, outcome, reason })}>
            {lost ? "Mark lost" : "Disqualify"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Reason" htmlFor="close-reason" required error={fieldErrors(close.error).reason}>
          <LookupTextSelect id="close-reason" listKey={lost ? "LOSS_REASON" : "DISQUALIFY_REASON"} value={reason} onChange={setReason} placeholder="Choose a reason" />
        </Field>
        <ErrorNotice error={formError(close.error)} />
      </div>
    </Modal>
  );
}

function ReopenModal({ leadId, phaseLabel, onClose }: { leadId: string; phaseLabel: string; onClose: () => void }) {
  const trpc = useTRPC();
  const invalidate = useInvalidateLeads();
  const reopen = useMutation(
    trpc.leads.reopen.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Reopen lead"
      description={`The lead goes back to the ${phaseLabel} phase with its details and checklist intact.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={reopen.isPending} onClick={() => reopen.mutate({ id: leadId })}>
            Reopen
          </Button>
        </>
      }
    >
      <ErrorNotice error={formError(reopen.error)} />
    </Modal>
  );
}
