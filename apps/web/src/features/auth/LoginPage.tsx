import { useState, type CSSProperties, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import { useTRPC } from "@/lib/trpc";
import { tornEdgePolygon } from "./torn-edge";

const tornEdgeStyle = { "--torn-edge": tornEdgePolygon("left") } as CSSProperties;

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
  const from = (location.state as { from?: string } | null)?.from ?? "/";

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
    <div className="login-backdrop relative flex min-h-screen items-center justify-center p-4 md:p-10">
      <div className="absolute inset-0 bg-brand-navy/80 backdrop-blur-sm" aria-hidden />

      <div className="login-frame relative flex w-full max-w-5xl flex-col-reverse overflow-hidden shadow-[0_30px_60px_rgba(0,0,0,0.55)] md:aspect-[3/2] md:flex-row">
        <div className="absolute inset-0 bg-gradient-to-t from-brand-navy/85 via-brand-navy/20 to-transparent" aria-hidden />
        <div className="login-photo relative flex min-h-56 items-end p-8 md:flex-1 md:p-12">
          <div className="absolute inset-0 bg-gradient-to-t from-brand-navy/85 via-brand-navy/20 to-transparent md:hidden" aria-hidden />
          <div className="relative font-display text-white [text-shadow:0_2px_8px_rgba(0,0,0,0.4)]">
            <p className="text-2xl font-extrabold leading-tight tracking-wide sm:text-4xl">MICRO FINANCE ZAMBIA</p>
            <div className="mt-3 h-[3px] w-16 bg-brand-red" aria-hidden />
            <p className="mt-3 text-sm font-semibold tracking-[0.14em] sm:text-base">CUSTOMER RELATIONSHIP MANAGEMENT</p>
          </div>
        </div>

        {/* Torn-paper panel; the drop shadow sits on the wrapper because clip-path clips its own shadow. */}
        <div className="relative z-10 md:w-[46%] md:drop-shadow-[-6px_0_8px_rgba(0,0,0,0.3)]" style={tornEdgeStyle}>
          <div className="torn-panel flex h-full items-center justify-center bg-white px-8 py-12 sm:px-12 md:pl-[16%] md:pr-12">
            <form onSubmit={onSubmit} className="w-full max-w-xs space-y-5">
              <img src="/mfz-logo-tight.png" alt="Micro Finance Zambia Limited, part of Atlas Mara" className="mb-8 w-full max-w-[260px]" />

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

              <p className="pt-4 text-xs text-slate-500">Forgot your password? Contact your system administrator.</p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
