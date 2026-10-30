import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Landmark, TriangleAlert } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Field, Input, Modal, Panel, PanelHeader, Spinner, Table } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney, humanize } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { syncStatusTone } from "./status";

// Read-only LMS loan summary for the customer 360 page. The LMS is the source of truth.
export default function CustomerLoansPanel({ customerId }: { customerId: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const canManage = can("integrations.manage");
  const summary = useQuery(trpc.lms.customerSummary.queryOptions({ customerId }));

  const [externalId, setExternalId] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const invalidate = () => queryClient.invalidateQueries(trpc.lms.pathFilter());

  const link = useMutation(
    trpc.lms.linkCustomer.mutationOptions({
      onSuccess: () => {
        setExternalId("");
        return invalidate();
      },
    }),
  );
  const unlink = useMutation(
    trpc.lms.unlinkCustomer.mutationOptions({
      onSuccess: () => {
        setConfirmUnlink(false);
        return invalidate();
      },
    }),
  );

  function onLink(e: FormEvent) {
    e.preventDefault();
    if (externalId.trim()) link.mutate({ customerId, externalCustomerId: externalId.trim() });
  }

  const data = summary.data;

  return (
    <Panel>
      <PanelHeader
        title="Loans (from LMS)"
        description={
          data?.link
            ? `Read-only — source: LMS · last synced ${data.link.lastSyncedAt ? formatDateTime(data.link.lastSyncedAt) : "never"}`
            : "Read-only — source: LMS"
        }
        actions={
          data?.link && canManage ? (
            <Button variant="ghost" size="sm" onClick={() => setConfirmUnlink(true)}>
              Unlink
            </Button>
          ) : undefined
        }
      />

      {summary.isPending ? (
        <Spinner />
      ) : summary.isError ? (
        <ErrorNotice error={summary.error} className="m-5" />
      ) : (
        <>
          {data!.link && (
            <div className="flex flex-wrap items-center gap-2 px-5 pt-4 text-sm text-ink-muted">
              <span>
                LMS customer <span className="font-medium text-ink">{data!.link.externalCustomerId}</span>
              </span>
              <Badge tone={syncStatusTone(data!.link.syncStatus)}>{humanize(data!.link.syncStatus)}</Badge>
              {data!.stale && (
                <Badge tone="amber">
                  <TriangleAlert className="mr-1 size-3" aria-hidden /> May be out of date
                </Badge>
              )}
              {data!.link.lastError && <span className="text-danger">{data!.link.lastError}</span>}
            </div>
          )}

          {!data!.link && (
            <div className="px-5 pt-4 text-sm text-ink-muted">
              <p>
                This customer isn't linked to an LMS customer, so no loan information is received.
                {data!.loans.length > 0 && " The loans below are from a previous link and may be out of date."}
              </p>
              {canManage && (
                <form onSubmit={onLink} className="mt-3 flex flex-wrap items-end gap-2">
                  <Field label="Link to LMS customer" htmlFor="lms-external-id" className="min-w-56 flex-1">
                    <Input
                      id="lms-external-id"
                      value={externalId}
                      onChange={(e) => setExternalId(e.target.value)}
                      placeholder="LMS customer ID, e.g. LMS-1001"
                      maxLength={100}
                    />
                  </Field>
                  <Button type="submit" loading={link.isPending} disabled={!externalId.trim()}>
                    Link
                  </Button>
                </form>
              )}
              <ErrorNotice error={link.error} className="mt-3" />
              {link.data && link.data.retried > 0 && (
                <p className="mt-3 text-positive">
                  Reprocessed {link.data.retried} waiting LMS event(s); {link.data.processed} succeeded.
                </p>
              )}
            </div>
          )}

          {data!.loans.length === 0 ? (
            <EmptyState
              icon={<Landmark className="size-6" />}
              title="No loans received"
              description={data!.link ? "The LMS hasn't sent any loans for this customer yet." : undefined}
            />
          ) : (
            <div className="mt-4">
              <Table head={["Product", "Status", "Principal", "Outstanding", "Next due", "Overdue"]} minWidth={760}>
                {data!.loans.map((loan) => {
                  const overdue = Number(loan.overdueAmount ?? 0) > 0;
                  return (
                    <tr key={loan.id}>
                      <td>
                        <p className="font-medium text-ink">{loan.productName ?? "Loan"}</p>
                        <p className="text-xs text-ink-muted">{loan.externalLoanId}</p>
                      </td>
                      <td>
                        <Badge tone={overdue ? "red" : "neutral"}>{humanize(loan.loanStatus)}</Badge>
                      </td>
                      <td className="tabular-nums">{formatMoney(loan.principalAmount, loan.currency ?? "ZMW")}</td>
                      <td className="tabular-nums">{formatMoney(loan.outstandingBalance, loan.currency ?? "ZMW")}</td>
                      <td className="tabular-nums">
                        {loan.nextDueAt ? (
                          <>
                            {formatMoney(loan.nextDueAmount, loan.currency ?? "ZMW")}
                            <span className="block text-xs text-ink-muted">{formatDate(loan.nextDueAt)}</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className={overdue ? "font-medium tabular-nums text-danger" : "tabular-nums text-ink-muted"}>
                        {formatMoney(loan.overdueAmount, loan.currency ?? "ZMW")}
                      </td>
                    </tr>
                  );
                })}
              </Table>
              <p className="border-t border-line px-5 py-3 text-xs text-ink-muted">
                Figures as reported by the LMS{data!.asOf ? ` at ${formatDateTime(data!.asOf)}` : ""}. The CRM never changes loan balances.
              </p>
            </div>
          )}
        </>
      )}

      <Modal
        open={confirmUnlink}
        onClose={() => setConfirmUnlink(false)}
        title="Unlink from LMS?"
        description="The CRM will stop receiving loan updates for this customer. Existing loan figures are kept as history."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmUnlink(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate({ customerId })}>
              Unlink
            </Button>
          </>
        }
      >
        <ErrorNotice error={unlink.error} />
        <p className="text-sm text-ink">
          LMS customer <span className="font-medium">{data?.link?.externalCustomerId}</span> will be unlinked.
        </p>
      </Modal>
    </Panel>
  );
}
