import { useQuery } from "@tanstack/react-query";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import type { CustomerData } from "./common";

// LMS statuses treated as closed. Confirm against the LMS's actual status values.
const CLOSED_LOAN_STATUSES = ["CLOSED", "SETTLED", "PAID_OFF", "PAID", "WRITTEN_OFF", "CANCELLED", "REJECTED"];

/** Headline figures for a customer: LMS loans and open pipeline. Shared by the header strip and overview. */
export function useCustomerFigures(c: CustomerData) {
  const trpc = useTRPC();
  const can = useCan();
  const canOpps = can("opportunities.read");
  const loans = useQuery(trpc.lms.customerSummary.queryOptions({ customerId: c.id }));
  const opps = useQuery({ ...trpc.opportunities.list.queryOptions({ customerId: c.id, status: "OPEN", page: 1, pageSize: 100 }), enabled: canOpps });

  const activeLoans = (loans.data?.loans ?? []).filter((l) => !CLOSED_LOAN_STATUSES.includes(l.loanStatus.toUpperCase()));
  const loanCurrency = activeLoans[0]?.currency ?? "ZMW";
  const openItems = opps.data?.items ?? [];
  const oppCurrency = openItems[0]?.currency ?? "ZMW";

  return {
    loans: {
      pending: loans.isPending,
      error: loans.isError,
      linked: !!loans.data?.link,
      stale: !!loans.data?.stale,
      asOf: loans.data?.asOf ?? null,
      active: activeLoans.length,
      currency: loanCurrency,
      outstanding: activeLoans.reduce((n, l) => n + Number(l.outstandingBalance ?? 0), 0),
      overdue: activeLoans.reduce((n, l) => n + Number(l.overdueAmount ?? 0), 0),
    },
    pipeline: {
      allowed: canOpps,
      pending: canOpps && opps.isPending,
      count: opps.data?.total ?? 0,
      currency: oppCurrency,
      value: openItems.filter((o) => (o.currency ?? oppCurrency) === oppCurrency).reduce((n, o) => n + Number(o.estimatedValue ?? 0), 0),
    },
  };
}

/** What's missing from a customer's profile, for the completeness hint. */
export function missingProfileItems(c: CustomerData) {
  return [
    !c.primaryPhone && "Phone number",
    !c.primaryEmail && "Email address",
    c.customerType === "INDIVIDUAL" && !c.dateOfBirth && "Date of birth",
    c.addresses.length === 0 && "Address",
    c.identifiers.length === 0 && "Identity number",
    c.contacts.length === 0 && "Reference contacts",
  ].filter(Boolean) as string[];
}
