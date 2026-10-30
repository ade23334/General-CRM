import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Users } from "lucide-react";
import { Badge, Button, EmptyState, ErrorNotice, Modal, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { formatDateTime, humanize, initials } from "@/lib/format";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { OneTimeSecret, StatusBadgeTone, formError } from "../settings/shared";
import { UserFormFields, emptyUserForm, type UserFormValues } from "./UserForm";

const STATUSES = ["ACTIVE", "INVITED", "SUSPENDED", "DISABLED"] as const;

function CreateUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const can = useCan();
  const [form, setForm] = useState<UserFormValues>(emptyUserForm);
  const [created, setCreated] = useState<{ name: string; email: string; password: string } | null>(null);
  const create = useMutation(
    trpc.users.create.mutationOptions({
      onSuccess: async (res) => {
        setCreated({ name: `${res.user.firstName} ${res.user.lastName}`, email: res.user.email, password: res.temporaryPassword });
        await queryClient.invalidateQueries(trpc.users.pathFilter());
      },
    }),
  );
  const err = formError(create.error);

  function close() {
    setForm(emptyUserForm);
    setCreated(null);
    create.reset();
    onClose();
  }

  function submit() {
    create.mutate({ ...form, roleIds: can("roles.manage") ? form.roleIds : undefined });
  }

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={created ? "User created" : "Add user"}
      description={created ? undefined : "The user gets a temporary password to sign in with."}
      footer={
        created ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button loading={create.isPending} onClick={submit}>
              Create user
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="space-y-4">
          <p className="text-sm text-ink">
            <span className="font-medium">{created.name}</span> can now sign in as <span className="font-medium">{created.email}</span>.
          </p>
          <OneTimeSecret label="Temporary password" value={created.password} />
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <UserFormFields value={form} onChange={setForm} mode="create" errors={err.fields} message={err.message} />
          <button type="submit" className="hidden" />
        </form>
      )}
    </Modal>
  );
}

export default function UsersList() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const can = useCan();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [branchId, setBranchId] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const debounced = useDebounced(search);

  const branches = useQuery(trpc.branches.options.queryOptions());
  const users = useQuery({
    ...trpc.users.list.queryOptions({
      page,
      pageSize: 25,
      search: debounced || undefined,
      status: (status || undefined) as (typeof STATUSES)[number] | undefined,
      branchId: branchId || undefined,
    }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search name or email…"
          />
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-40"
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setPage(1);
            }}
            className="w-48"
            aria-label="Filter by branch"
          >
            <option value="">All branches</option>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          {can("users.manage") && (
            <Button className="ml-auto" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Add user
            </Button>
          )}
        </div>

        {users.isPending ? (
          <Spinner />
        ) : users.isError ? (
          <div className="p-5">
            <ErrorNotice error={users.error} />
          </div>
        ) : users.data.items.length === 0 ? (
          <EmptyState
            icon={<Users className="size-8" />}
            title={debounced || status || branchId ? "No users match these filters" : "No users yet"}
          />
        ) : (
          <>
            <Table head={["User", "Branch", "Employee type & groups", "Status", "Last sign-in"]}>
              {users.data.items.map((u) => {
                const name = `${u.firstName} ${u.lastName}`;
                return (
                  <tr
                    key={u.id}
                    className="cursor-pointer hover:bg-surface/60"
                    onClick={() => navigate(u.id)}
                    onKeyDown={(e) => e.key === "Enter" && navigate(u.id)}
                    tabIndex={0}
                  >
                    <td>
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-tint text-xs font-semibold text-navy">
                          {initials(name)}
                        </span>
                        <div className="min-w-0">
                          <p className="font-medium text-link">{name}</p>
                          <p className="truncate text-xs text-ink-muted">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="text-ink-muted">{u.branch?.name ?? "—"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {u.employeeType ? <Badge tone="blue">{u.employeeType.name}</Badge> : <Badge tone="amber">No employee type</Badge>}
                        {u.roles.map((r) => (
                          <Badge key={r.id} tone="neutral">
                            {r.name}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td>
                      <Badge tone={StatusBadgeTone(u.status)}>{humanize(u.status)}</Badge>
                    </td>
                    <td className="text-ink-muted">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</td>
                  </tr>
                );
              })}
            </Table>
            <Pagination page={page} pageSize={users.data.pageSize} total={users.data.total} onPage={setPage} />
          </>
        )}
      </Panel>
      <CreateUserModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
