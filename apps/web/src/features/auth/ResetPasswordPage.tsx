import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Circle, Eye, EyeOff, LockKeyhole, TriangleAlert } from "lucide-react";
import { PASSWORD_RULES } from "@mfcrm/contracts";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import AuthLayout, { authButtonClass, authFieldClass, authInputClass } from "./AuthLayout";

function PasswordField({ label, value, onChange, show, onToggle, autoFocus }: { label: string; value: string; onChange: (v: string) => void; show: boolean; onToggle: () => void; autoFocus?: boolean }) {
  return (
    <label className={authFieldClass}>
      <LockKeyhole className="size-4 shrink-0 text-brand-blue" aria-hidden />
      <span className="sr-only">{label}</span>
      <input
        type={show ? "text" : "password"}
        autoComplete="new-password"
        required
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label.toLowerCase()}
        className={authInputClass}
      />
      <button type="button" onClick={onToggle} className="text-brand-blue hover:text-brand-navy" aria-label={show ? "Hide passwords" : "Show passwords"}>
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </label>
  );
}

export default function ResetPasswordPage() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const tokenLooksValid = /^[A-Za-z0-9_-]{43}$/.test(token);

  const check = useQuery({ ...trpc.auth.checkResetToken.queryOptions({ token }), enabled: tokenLooksValid, retry: false });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const reset = useMutation(
    trpc.auth.resetPassword.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.auth.me.queryFilter());
        navigate("/login", { replace: true, state: { resetDone: true } });
      },
    }),
  );

  const rulesMet = PASSWORD_RULES.every((r) => r.test(password));
  const matches = password.length > 0 && password === confirm;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!rulesMet || !matches) return;
    reset.mutate({ token, password, confirmPassword: confirm });
  }

  const invalid = !tokenLooksValid || (check.isSuccess && !check.data.valid) || check.isError;
  if (invalid) {
    return (
      <AuthLayout>
        <div className="space-y-5">
          <span className="grid size-11 place-items-center rounded-full bg-amber-50 text-amber-600">
            <TriangleAlert className="size-5" aria-hidden />
          </span>
          <h1 className="font-display text-2xl font-bold tracking-[0.08em] text-brand-navy">LINK EXPIRED</h1>
          <p className="text-sm leading-relaxed text-slate-600">
            {check.error?.data?.code === "TOO_MANY_REQUESTS"
              ? check.error.message
              : "This reset link has expired, has already been used, or isn't complete. Request a new one and use the most recent SMS."}
          </p>
          <Link to="/forgot-password" className={cn(authButtonClass, "inline-block")}>
            REQUEST A NEW LINK
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} className="space-y-5">
        <h1 className="font-display text-2xl font-bold tracking-[0.08em] text-brand-navy">NEW PASSWORD</h1>
        <p className="text-sm text-slate-600">
          {check.data?.valid ? `Hi ${check.data.firstName}, choose` : "Choose"} a new password. You'll be signed out of every device and can sign in with the new one.
        </p>

        {reset.error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
            {reset.error.message}
          </p>
        )}

        <div className="space-y-4">
          <PasswordField label="New password" value={password} onChange={setPassword} show={show} onToggle={() => setShow((v) => !v)} autoFocus />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} show={show} onToggle={() => setShow((v) => !v)} />
        </div>

        <ul className="space-y-1 text-xs" aria-label="Password requirements">
          {PASSWORD_RULES.map((r) => {
            const ok = r.test(password);
            return (
              <li key={r.id} className={cn("flex items-center gap-2", ok ? "text-positive" : "text-slate-500")}>
                {ok ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />} {r.label}
              </li>
            );
          })}
          <li className={cn("flex items-center gap-2", matches ? "text-positive" : "text-slate-500")}>
            {matches ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />} Both passwords match
          </li>
        </ul>

        <button type="submit" disabled={reset.isPending || check.isPending || !rulesMet || !matches} className={authButtonClass}>
          {reset.isPending ? "SAVING…" : "SET PASSWORD"}
        </button>
      </form>
    </AuthLayout>
  );
}
