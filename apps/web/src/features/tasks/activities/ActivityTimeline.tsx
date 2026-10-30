// Logged calls/meetings/visits for a lead, customer or opportunity, with "Log activity".
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessagesSquare, Plus, Trash2 } from "lucide-react";
import { ACTIVITY_TYPE_LABELS } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, Panel, PanelHeader, Spinner } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { TYPE_ICONS } from "../shared";
import LogActivityModal from "./LogActivityModal";

const PAGE = 10;

export default function ActivityTimeline({ leadId, customerId, opportunityId, title }: { leadId?: string; customerId?: string; opportunityId?: string; title?: string }) {
  const trpc = useTRPC();
  const can = useCan();
  const queryClient = useQueryClient();
  const [pageSize, setPageSize] = useState(PAGE);
  const [logging, setLogging] = useState(false);
  const canRead = can("tasks.read");
  const activities = useQuery({ ...trpc.tasks.activities.list.queryOptions({ leadId, customerId, opportunityId, page: 1, pageSize }), enabled: canRead });
  const remove = useMutation(
    trpc.tasks.activities.remove.mutationOptions({
      onSettled: () => queryClient.invalidateQueries(trpc.tasks.pathFilter()),
    }),
  );

  if (!canRead) return null;

  return (
    <Panel>
      <PanelHeader
        title={title ?? "Activity log"}
        description="Calls, meetings and visits."
        actions={
          can("tasks.manage") && (
            <Button size="sm" variant="secondary" onClick={() => setLogging(true)}>
              <Plus className="size-4" aria-hidden /> Log activity
            </Button>
          )
        }
      />
      <ErrorNotice error={remove.error} className="mx-5 mt-4" />
      {activities.isPending ? (
        <Spinner />
      ) : activities.isError ? (
        <ErrorNotice error={activities.error} className="m-5" />
      ) : activities.data.items.length === 0 ? (
        <EmptyState icon={<MessagesSquare className="size-7" />} title="No activity logged yet" description="Log calls, meetings and visits so the next person knows what happened." />
      ) : (
        <>
          <ol className="px-5 py-4">
            {activities.data.items.map((a, i) => {
              const Icon = TYPE_ICONS[a.type];
              const last = i === activities.data.items.length - 1;
              return (
                <li key={a.id} className="relative flex gap-3 pb-5 last:pb-0">
                  {!last && <span className="absolute left-4 top-9 h-[calc(100%-2.25rem)] w-px bg-line" aria-hidden />}
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-tint text-navy" title={ACTIVITY_TYPE_LABELS[a.type]}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-ink">{a.subject}</p>
                      {a.canRemove && (
                        <button
                          onClick={() => window.confirm("Remove this activity? This is recorded in the audit log.") && remove.mutate({ id: a.id })}
                          className="shrink-0 rounded p-1 text-ink-muted hover:bg-red-50 hover:text-danger"
                          aria-label="Remove activity"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                    {a.outcome && <p className="mt-0.5 text-sm text-ink">{a.outcome}</p>}
                    {a.description && <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink-muted">{a.description}</p>}
                    <p className="mt-1 text-xs text-ink-muted">
                      {ACTIVITY_TYPE_LABELS[a.type]} · {a.createdBy.name} · {formatDateTime(a.occurredAt)}
                      {a.durationMinutes ? ` · ${a.durationMinutes} min` : ""}
                      {a.task ? ` · completed “${a.task.title}”` : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          {activities.data.total > activities.data.items.length && (
            <div className="border-t border-line px-5 py-3 text-center">
              <button onClick={() => setPageSize((n) => n + PAGE)} className="text-sm font-medium text-link hover:underline">
                Show more ({activities.data.total - activities.data.items.length})
              </button>
            </div>
          )}
        </>
      )}
      {logging && <LogActivityModal defaults={{ leadId, customerId, opportunityId }} onClose={() => setLogging(false)} />}
    </Panel>
  );
}
