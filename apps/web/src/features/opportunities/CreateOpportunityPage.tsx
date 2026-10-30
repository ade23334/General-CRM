import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check } from "lucide-react";
import { Field, Input, PageHeader, Panel } from "@/components/ui";
import { useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import OpportunityForm, { emptyOpportunityForm, formToInput } from "./OpportunityForm";
import { errorText } from "./shared";

type LinkKind = "customer" | "lead";

/** Searchable picker for the customer or lead the opportunity belongs to. */
function LinkPicker({
  kind,
  selectedId,
  onKind,
  onSelect,
  locked,
}: {
  kind: LinkKind;
  selectedId: string;
  onKind: (k: LinkKind) => void;
  onSelect: (id: string, name: string) => void;
  locked: boolean;
}) {
  const trpc = useTRPC();
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const query = { search: debounced || undefined };
  const customers = useQuery({ ...trpc.customers.options.queryOptions(query), enabled: !locked && kind === "customer" });
  const leads = useQuery({ ...trpc.leads.options.queryOptions(query), enabled: !locked && kind === "lead" });
  const results = (kind === "customer" ? customers.data : leads.data) ?? [];
  const loading = kind === "customer" ? customers.isPending : leads.isPending;

  if (locked) {
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-ink">Linked to</p>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-brand-tint px-3 py-2.5 text-sm">
          <span className="capitalize text-navy">The {kind} you came from</span>
          <Link to={`/${kind}s/${selectedId}`} className="text-link hover:text-navy">
            View {kind}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-sm font-medium text-ink">
        Linked to<span className="text-danger"> *</span>
      </legend>
      <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-sm" role="radiogroup" aria-label="Link to">
        {(["customer", "lead"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => onKind(k)}
            className={cn("rounded-md px-3 py-1.5 capitalize", kind === k ? "bg-white font-medium text-navy shadow-sm" : "text-ink-muted")}
          >
            {k}
          </button>
        ))}
      </div>
      <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${kind}s by name or reference…`} />
      <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {loading && <li className="px-3 py-2.5 text-sm text-ink-muted">Loading…</li>}
        {!loading && results.length === 0 && <li className="px-3 py-2.5 text-sm text-ink-muted">No {kind}s found.</li>}
        {results.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onSelect(r.id, r.name)}
              className={cn(
                "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-surface",
                r.id === selectedId && "bg-brand-tint",
              )}
            >
              <span>
                <span className="font-medium text-ink">{r.name}</span>
                <span className="ml-2 text-xs text-ink-muted">{r.reference}</span>
              </span>
              {r.id === selectedId && <Check className="size-4 text-navy" aria-label="Selected" />}
            </button>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export default function CreateOpportunityPage() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const presetCustomer = params.get("customerId");
  const presetLead = params.get("leadId");

  const [kind, setKind] = useState<LinkKind>(presetLead ? "lead" : "customer");
  const [linkedId, setLinkedId] = useState(presetCustomer ?? presetLead ?? "");
  const [linkError, setLinkError] = useState<string>();

  const create = useMutation(
    trpc.opportunities.create.mutationOptions({
      onSuccess: async (o) => {
        await queryClient.invalidateQueries(trpc.opportunities.pathFilter());
        navigate(`/opportunities/${o.id}`, { replace: true });
      },
    }),
  );

  const back = presetCustomer ? `/customers/${presetCustomer}` : presetLead ? `/leads/${presetLead}` : "/opportunities";

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="New opportunity"
        back={
          <Link to={back} className="inline-flex items-center gap-1.5 text-sm text-link hover:text-navy">
            <ArrowLeft className="size-4" /> Back
          </Link>
        }
      />
      <Panel className="p-5 sm:p-6">
        <OpportunityForm
          mode="create"
          campaignHint={kind === "lead" ? "Leave as “No campaign” to use the lead’s campaign, if it has one." : undefined}
          initial={emptyOpportunityForm()}
          submitting={create.isPending}
          error={linkError ?? errorText(create.error)}
          onCancel={() => navigate(back)}
          onSubmit={(values) => {
            if (!linkedId) {
              setLinkError(`Choose the ${kind} this opportunity is for.`);
              return;
            }
            setLinkError(undefined);
            create.mutate({
              ...formToInput(values),
              customerId: kind === "customer" ? linkedId : undefined,
              leadId: kind === "lead" ? linkedId : undefined,
            });
          }}
        >
          <Field label="" className="[&>label]:hidden">
            <LinkPicker
              kind={kind}
              selectedId={linkedId}
              locked={Boolean(presetCustomer || presetLead)}
              onKind={(k) => {
                setKind(k);
                setLinkedId("");
              }}
              onSelect={(id) => {
                setLinkedId(id);
                setLinkError(undefined);
              }}
            />
          </Field>
          {(presetCustomer || presetLead) && (
            <p className="-mt-2 text-xs text-ink-muted">
              Linked to the {kind} you came from.{" "}
              <Link to="/opportunities/new" className="text-link hover:text-navy">
                Choose a different one
              </Link>
            </p>
          )}
        </OpportunityForm>
      </Panel>
    </div>
  );
}
