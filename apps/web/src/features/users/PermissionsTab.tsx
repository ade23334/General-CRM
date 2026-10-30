import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Minus } from "lucide-react";
import type { PermissionCode } from "@mfcrm/contracts";
import { Button, EmptyState, ErrorNotice, Modal, Panel, Spinner } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { formError } from "../settings/shared";
import { areaLabel } from "./permissionAreas";
import { PermissionSourceChips } from "./PermissionSources";

type HolderType = "EMPLOYEE_TYPE" | "GROUP";
interface Column {
  holderType: HolderType;
  id: string;
  name: string;
  inactive: boolean;
  codes: string[];
}

function HoldersModal({ code, description, onClose }: { code: PermissionCode; description: string; onClose: () => void }) {
  const trpc = useTRPC();
  const holders = useQuery(trpc.users.permissions.holders.queryOptions({ code }));
  const granted = holders.data?.filter((h) => h.granted) ?? [];
  const denied = holders.data?.filter((h) => !h.granted) ?? [];

  return (
    <Modal open onClose={onClose} size="lg" title="Who has this permission" description={`${description} (${code})`} footer={<Button onClick={onClose}>Close</Button>}>
      {holders.isPending ? (
        <Spinner />
      ) : holders.isError ? (
        <ErrorNotice error={holders.error} />
      ) : holders.data.length === 0 ? (
        <EmptyState title="No active user has this permission" />
      ) : (
        <div className="space-y-5">
          {[
            { title: `Has it (${granted.length})`, rows: granted },
            { title: `Denied individually (${denied.length})`, rows: denied },
          ]
            .filter((g) => g.rows.length)
            .map((g) => (
              <section key={g.title}>
                <h3 className="mb-2 text-sm font-semibold text-ink">{g.title}</h3>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {g.rows.map((h) => (
                    <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0">
                        <Link to={`/users/${h.id}`} className="text-sm font-medium text-link hover:text-navy" onClick={onClose}>
                          {h.name}
                        </Link>
                        <p className="truncate text-xs text-ink-muted">{h.email}</p>
                      </div>
                      <PermissionSourceChips sources={h.sources} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </Modal>
  );
}

export default function PermissionsTab() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const canManage = can("roles.manage");
  const matrix = useQuery(trpc.users.permissions.matrix.queryOptions());
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ code: PermissionCode; description: string } | null>(null);

  const toggle = useMutation(trpc.users.permissions.setHolderPermission.mutationOptions());

  async function onToggle(col: Column, code: string, granted: boolean) {
    const key = `${col.holderType}:${col.id}:${code}`;
    setError(null);
    setSaving((s) => new Set(s).add(key));
    try {
      await toggle.mutateAsync({ holderType: col.holderType, holderId: col.id, code: code as PermissionCode, granted });
      await queryClient.invalidateQueries(trpc.users.pathFilter());
    } catch (err) {
      setError(`Couldn't change “${code}” for ${col.name}: ${formError(err as { message: string }).message}`);
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  }

  if (matrix.isPending) return <Spinner />;
  if (matrix.isError) return <ErrorNotice error={matrix.error} />;

  const columns: Column[] = [
    ...matrix.data.employeeTypes.map((t) => ({ holderType: "EMPLOYEE_TYPE" as const, id: t.id, name: t.name, inactive: !t.isActive, codes: t.codes })),
    ...matrix.data.groups.map((g) => ({ holderType: "GROUP" as const, id: g.id, name: g.name, inactive: false, codes: g.codes })),
  ];
  const areas = new Map<string, typeof matrix.data.permissions>();
  for (const p of matrix.data.permissions) areas.set(p.area, [...(areas.get(p.area) ?? []), p]);

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        A user's permissions are their <strong className="font-medium text-ink">employee type</strong> plus every{" "}
        <strong className="font-medium text-ink">group</strong> they're in, plus individual exceptions set on their user page. An individual
        denial always wins. {canManage ? "Tick a box to give a permission; changes save immediately and apply on the user's next action." : ""}
      </p>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <Panel className="overflow-hidden">
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 min-w-64 border-b border-r border-line bg-[#f6f8fb] px-4 py-3 text-[13px] font-medium text-ink-muted">
                  Permission
                </th>
                {columns.map((c) => (
                  <th
                    key={`${c.holderType}:${c.id}`}
                    className={cn(
                      "sticky top-0 z-20 min-w-28 border-b border-line bg-[#f6f8fb] px-3 py-3 text-center align-bottom",
                      c.holderType === "GROUP" && columns.find((x) => x.holderType === "GROUP")?.id === c.id && "border-l-2 border-l-line",
                    )}
                  >
                    <span className={cn("block text-[10px] font-semibold uppercase tracking-wide", c.holderType === "GROUP" ? "text-ink-muted" : "text-link")}>
                      {c.holderType === "GROUP" ? "Group" : "Type"}
                      {c.inactive ? " · inactive" : ""}
                    </span>
                    <span className="mt-0.5 block text-[13px] font-medium leading-tight text-ink">{c.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...areas.entries()].map(([area, perms]) => (
                <Fragment key={area}>
                  <tr>
                    <th
                      colSpan={columns.length + 1}
                      className="sticky left-0 border-b border-line bg-surface px-4 py-2 text-xs font-semibold uppercase tracking-wide text-ink-muted"
                    >
                      {areaLabel(area)}
                    </th>
                  </tr>
                  {perms.map((p) => (
                    <tr key={p.code} className="hover:bg-surface/50">
                      <th scope="row" className="sticky left-0 z-10 border-b border-r border-line bg-white px-4 py-2.5 text-left font-normal">
                        <button
                          type="button"
                          onClick={() => setOpen({ code: p.code as PermissionCode, description: p.description })}
                          className="text-left text-ink hover:text-link"
                          title="See who has this permission"
                        >
                          {p.description}
                        </button>
                        <span className="block font-mono text-[11px] text-ink-muted">{p.code}</span>
                      </th>
                      {columns.map((c) => {
                        const key = `${c.holderType}:${c.id}:${p.code}`;
                        const has = c.codes.includes(p.code);
                        const busy = saving.has(key);
                        return (
                          <td key={key} className="border-b border-line px-3 py-2.5 text-center">
                            {canManage ? (
                              busy ? (
                                <Loader2 className="mx-auto size-4 animate-spin text-ink-muted" aria-label="Saving" />
                              ) : (
                                <input
                                  type="checkbox"
                                  className="size-4 accent-navy"
                                  checked={has}
                                  aria-label={`${p.description} for ${c.name}`}
                                  onChange={() => onToggle(c, p.code, !has)}
                                />
                              )
                            ) : has ? (
                              <Check className="mx-auto size-4 text-positive" aria-label="Yes" />
                            ) : (
                              <Minus className="mx-auto size-4 text-line" aria-label="No" />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {open && <HoldersModal code={open.code} description={open.description} onClose={() => setOpen(null)} />}
    </div>
  );
}
