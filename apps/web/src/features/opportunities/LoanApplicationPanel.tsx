import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Send } from "lucide-react";
import { Badge, Button, DetailList, ErrorNotice, Modal, Panel, PanelHeader, type BadgeTone } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";

const DELIVERY: Record<string, { label: string; tone: BadgeTone }> = {
  QUEUED: { label: "Waiting to send", tone: "neutral" },
  SENDING: { label: "Sending", tone: "blue" },
  SUBMITTED: { label: "With the LMS", tone: "green" },
  RETRYING: { label: "Couldn't send yet, will retry", tone: "amber" },
  FAILED: { label: "Not sent", tone: "red" },
};

const lmsTone = (s: string | null): BadgeTone =>
  !s ? "neutral" : /approved|disbursed/.test(s) ? "green" : /declined|rejected|withdrawn/.test(s) ? "red" : /information/.test(s) ? "amber" : "blue";

/**
 * Hand-off of a won opportunity to the LMS as a loan application, and its progress there.
 * The LMS makes the credit decision; this only shows what it reports.
 */
export default function LoanApplicationPanel({ opportunityId }: { opportunityId: string }) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const can = useCan();
  const [confirming, setConfirming] = useState(false);
  const view = useQuery({
    ...trpc.lms.application.get.queryOptions({ opportunityId }),
    // While delivery is in progress, check back so the badge updates without a reload.
    refetchInterval: (q) => (q.state.data?.application && ["QUEUED", "SENDING", "RETRYING"].includes(q.state.data.application.delivery) ? 15_000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: trpc.lms.application.pathKey() });
  const submit = useMutation(trpc.lms.application.submit.mutationOptions({ onSuccess: async () => (setConfirming(false), await refresh()) }));
  const retry = useMutation(trpc.lms.application.retry.mutationOptions({ onSuccess: refresh }));

  const v = view.data;
  if (!v || (!v.enabled && !v.application)) return null;
  const a = v.application;
  const canManage = can("opportunities.manage");
  const d = a ? (DELIVERY[a.delivery] ?? DELIVERY.QUEUED!) : null;

  return (
    <Panel className="mt-6">
      <PanelHeader
        title="Loan application"
        description="Sends the customer, product, amount and verified documents to the loan system, which makes the credit decision."
        actions={
          <>
            {v.sandbox && <Badge tone="amber">Sandbox LMS</Badge>}
            {!a && canManage && (
              <Button onClick={() => setConfirming(true)} disabled={v.blockers.length > 0}>
                <Send className="size-4" aria-hidden /> Send to LMS
              </Button>
            )}
            {a && canManage && (a.delivery === "FAILED" || a.delivery === "RETRYING") && (
              <Button variant="secondary" loading={retry.isPending} onClick={() => retry.mutate({ opportunityId })}>
                <RotateCcw className="size-4" aria-hidden /> Try again now
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-4 px-5 py-5">
        <ErrorNotice error={view.error ?? retry.error} />
        {!a && v.blockers.length > 0 && (
          <div className="text-sm text-ink">
            <p className="font-medium">Before it can be sent:</p>
            <ul className="mt-1 list-disc pl-5 text-ink-muted">
              {v.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        )}
        {!a && v.blockers.length === 0 && <p className="text-sm text-ink-muted">Ready to send. Nothing has gone to the LMS yet.</p>}
        {a && d && (
          <>
            {a.lastError && a.delivery !== "SUBMITTED" && (
              <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-danger">
                {a.lastError}
                {a.delivery === "RETRYING" && a.nextAttemptAt && <> · next try {formatDateTime(a.nextAttemptAt)}</>}
              </p>
            )}
            <DetailList
              items={[
                { label: "Sending", value: <Badge tone={d.tone}>{d.label}</Badge> },
                { label: "LMS status", value: a.lmsStatus ? <Badge tone={lmsTone(a.lmsStatus)}>{a.lmsStatus.replace(/_/g, " ")}</Badge> : null },
                { label: "LMS reason", value: a.lmsStatusReason },
                { label: "LMS application", value: a.externalApplicationId ? <span className="font-mono">{a.externalApplicationId}</span> : null },
                { label: "Status as of", value: a.lmsStatusAt ? formatDateTime(a.lmsStatusAt) : null },
                { label: "Sent by", value: a.submittedAt ? `${a.submittedBy} on ${formatDateTime(a.submittedAt)}` : a.submittedBy },
                { label: "Attempts", value: a.attempts > 1 ? String(a.attempts) : null },
                // Needed by scripts/send-lms-application-update.ts when playing the LMS in development.
                { label: "CRM application id", value: v.sandbox ? <span className="select-all font-mono text-xs">{a.id}</span> : null },
              ]}
            />
          </>
        )}
      </div>

      <Modal
        open={confirming}
        onClose={() => (setConfirming(false), submit.reset())}
        title="Send to the LMS?"
        description="The loan system receives the application and makes the credit decision. This can't be undone from the CRM."
        footer={
          <>
            <Button variant="secondary" onClick={() => (setConfirming(false), submit.reset())}>
              Cancel
            </Button>
            <Button loading={submit.isPending} onClick={() => submit.mutate({ opportunityId })}>
              Send application
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink">
          <p>What&apos;s sent: the customer&apos;s name, date of birth, phone, email and identity number; the product, amount, term and purpose; the branch and officer; and a list of verified documents.</p>
          <p className="text-ink-muted">Check the amount and product are right first: corrections after sending are made in the LMS.</p>
          <ErrorNotice error={submit.error} />
        </div>
      </Modal>
    </Panel>
  );
}
