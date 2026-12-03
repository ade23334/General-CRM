import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import { useTRPC } from "@/lib/trpc";
import AuthLayout from "./AuthLayout";

function loginErrorMessage(error: { message: string; data?: { code?: string } | null }) {
  switch (error.data?.code) {
    case "UNAUTHORIZED":
    case "TOO_MANY_REQUESTS":
      return error.message;
    case "BAD_REQUEST":
      return "Enter a valid email address and password.";
    default:
      return "We couldn't sign you in right now. Please try again.";
  }
}

export default function LoginPage() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: string; resetDone?: boolean; idleMinutes?: number } | null;
  const from = state?.from ?? "/";
  const resetDone = !!state?.resetDone;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const me = useQuery(trpc.auth.me.queryOptions());
  const login = useMutation(
    trpc.auth.login.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.auth.me.queryFilter());
        navigate(from, { replace: true });
      },
      onError: () => setPassword(""),
    }),
  );

  if (me.data) return <Navigate to={from} replace />;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    login.mutate({ email, password, rememberMe });
  }

  return (
    <AuthLayout>
            <form onSubmit={onSubmit} className="space-y-5">
              {resetDone && (
                <p role="status" className="rounded-md bg-[#e3f4ed] px-3 py-2 text-sm text-positive">
                  Your password has been changed. Sign in with your new password.
                </p>
              )}
              {state?.idleMinutes && (
                <p role="status" className="rounded-md bg-brand-tint px-3 py-2 text-sm text-brand-navy">
                  You were signed out after {state.idleMinutes} minutes without activity, to protect customer information.
                </p>
              )}

              <h1 className="font-display text-2xl font-bold tracking-[0.08em] text-brand-navy">SIGN IN</h1>

              {login.error && (
                <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
                  {loginErrorMessage(login.error)}
                </p>
              )}

              <div className="space-y-4 pt-1">
                <label className="flex items-center gap-3 rounded-full bg-brand-tint px-4 py-2.5 focus-within:ring-2 focus-within:ring-brand-blue">
                  <UserRound className="size-4 shrink-0 text-brand-blue" aria-hidden />
                  <span className="sr-only">Email</span>
                  <input
                    type="email"
                    name="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="e-mail"
                    className="w-full bg-transparent text-sm text-brand-navy placeholder:text-brand-navy/60 focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-3 rounded-full bg-brand-tint px-4 py-2.5 focus-within:ring-2 focus-within:ring-brand-blue">
                  <LockKeyhole className="size-4 shrink-0 text-brand-blue" aria-hidden />
                  <span className="sr-only">Password</span>
                  <input
                    type={showPassword ? "text" : "password"}
                    name="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="password"
                    className="w-full bg-transparent text-sm text-brand-navy placeholder:text-brand-navy/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="text-brand-blue hover:text-brand-navy"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="size-4 accent-brand-navy"
                />
                Keep me signed in on this device
              </label>

              <button
                type="submit"
                disabled={login.isPending}
                className="rounded-full bg-brand-navy px-8 py-2.5 font-display text-sm font-bold tracking-[0.12em] text-white shadow-md transition hover:bg-brand-navy-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-70"
              >
                {login.isPending ? "SIGNING IN…" : "SIGN IN"}
              </button>

              <p className="pt-4 text-xs text-slate-500">
                <Link to="/forgot-password" className="font-medium text-brand-blue hover:text-brand-navy hover:underline">
                  Forgot your password?
                </Link>
              </p>
            </form>
    </AuthLayout>
  );
}
