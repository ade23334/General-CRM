import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Smartphone } from "lucide-react";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";

/**
 * The signed-in user's own mobile number. Changing it takes the current password and a code texted to the
 * new number, because this number also receives password-reset links.
 */
export default function MyPhonePanel() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const profile = useQuery(trpc.profile.get.queryOptions());
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: trpc.profile.pathKey() }), qc.invalidateQueries({ queryKey: trpc.notifications.pathKey() })]);

  const request = useMutation(trpc.profile.requestPhoneChange.mutationOptions({ onSuccess: async () => (setPassword(""), await refresh()) }));
  const confirm = useMutation(
    trpc.profile.confirmPhoneChange.mutationOptions({
      onSuccess: async () => {
        setEditing(false);
        setPhone("");
        setCode("");
        await refresh();
      },
    }),
  );
  const cancel = useMutation(trpc.profile.cancelPhoneChange.mutationOptions({ onSuccess: async () => (setCode(""), await refresh()) }));

  const p = profile.data;
  const pending = p?.pending;
  return (
    <Panel>
      <PanelHeader
        title="Your mobile number"
        description="Used for SMS notifications you choose, and for password-reset links. Changing it needs your password and a code sent to the new number."
      />
      <div className="space-y-4 p-5">
        <ErrorNotice error={profile.error} />
        {p && !pending && !editing && (
          <div className="flex flex-wrap items-center gap-4">
            <Smartphone className="size-5 text-ink-muted" aria-hidden />
            <div className="min-w-48 flex-1">
              <p className="text-[15px] font-medium text-ink">{p.phone ?? "No number yet"}</p>
              {p.phone && (
                <p className={p.phoneVerifiedAt ? "inline-flex items-center gap-1 text-xs text-positive" : "text-xs text-amber-700"}>
                  {p.phoneVerifiedAt ? (
                    <>
                      <BadgeCheck className="size-3.5" aria-hidden /> Confirmed {formatDateTime(p.phoneVerifiedAt)}
                    </>
                  ) : (
                    "Not confirmed: entered by an administrator. Confirm it to be sure SMS reaches you."
                  )}
                </p>
              )}
            </div>
            <Button variant="secondary" onClick={() => (setEditing(true), setPhone(p.phone && !p.phoneVerifiedAt ? p.phone : ""))}>
              {p.phone ? (p.phoneVerifiedAt ? "Change number" : "Confirm or change") : "Add a number"}
            </Button>
          </div>
        )}

        {p && !pending && editing && (
          <form
            className="grid max-w-xl gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              request.mutate({ phone, currentPassword: password });
            }}
          >
            <Field label="Mobile number" htmlFor="my-phone" hint="e.g. 0971 234 567 or +260 971 234 567">
              <Input id="my-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
            </Field>
            <Field label="Your current password" htmlFor="my-pw">
              <Input id="my-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <ErrorNotice error={request.error} className="mb-3" />
              <div className="flex gap-2">
                <Button type="submit" loading={request.isPending} disabled={!phone.trim() || !password}>
                  Send code
                </Button>
                <Button variant="secondary" type="button" onClick={() => (setEditing(false), request.reset())}>
                  Cancel
                </Button>
              </div>
            </div>
          </form>
        )}

        {pending && (
          <form
            className="max-w-xl space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              confirm.mutate({ code });
            }}
          >
            <p className="text-sm text-ink">
              We sent a 6-digit code to <span className="font-mono">{pending.phone}</span>. It expires at {formatDateTime(pending.expiresAt)}.
            </p>
            <Field label="Code" htmlFor="my-code">
              <Input id="my-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="w-36 font-mono tracking-widest" autoFocus />
            </Field>
            <ErrorNotice error={confirm.error ?? cancel.error} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={confirm.isPending} disabled={code.length !== 6}>
                Confirm number
              </Button>
              <Button variant="secondary" type="button" onClick={() => cancel.mutate()} loading={cancel.isPending}>
                Start again
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
