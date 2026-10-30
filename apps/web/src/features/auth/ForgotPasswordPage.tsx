import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, MessageSquareText, UserRound } from "lucide-react";
import { RESET_LINK_TTL_MINUTES } from "@mfcrm/contracts";
import { useTRPC } from "@/lib/trpc";
import AuthLayout, { authButtonClass, authFieldClass, authInputClass } from "./AuthLayout";

const backLink = (
  <Link to="/login" className="inline-flex items-center gap-1 text-xs font-medium text-brand-blue hover:text-brand-navy hover:underline">
    <ArrowLeft className="size-3.5" aria-hidden /> Back to sign in
  </Link>
);

export default function ForgotPasswordPage() {
  const trpc = useTRPC();
  const [email, setEmail] = useState("");
  const request = useMutation(trpc.auth.requestPasswordReset.mutationOptions());

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    request.mutate({ email });
  }

  if (request.isSuccess) {
    return (
      <AuthLayout>
        <div className="space-y-5">
          <span className="grid size-11 place-items-center rounded-full bg-brand-tint text-brand-blue">
            <MessageSquareText className="size-5" aria-hidden />
          </span>
          <h1 className="font-display text-2xl font-bold tracking-[0.08em] text-brand-navy">CHECK YOUR PHONE</h1>
          <p className="text-sm leading-relaxed text-slate-600">
            If <span className="font-medium text-brand-navy">{email}</span> belongs to an active account, we've sent a password reset link by SMS to the
            phone number on that profile. The link works once and expires in {RESET_LINK_TTL_MINUTES} minutes.
          </p>
          <p className="text-xs leading-relaxed text-slate-500">
            No SMS after a few minutes? Your profile may not have a phone number. Ask your system administrator to reset your password.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <button type="button" onClick={() => request.reset()} className="text-xs font-medium text-brand-blue hover:text-brand-navy hover:underline">
              Use a different email
            </button>
            {backLink}
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} className="space-y-5">
        <h1 className="font-display text-2xl font-bold tracking-[0.08em] text-brand-navy">RESET PASSWORD</h1>
        <p className="text-sm leading-relaxed text-slate-600">Enter your work email. We'll text a reset link to the phone number on your profile.</p>

        {request.error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
            {request.error.data?.code === "TOO_MANY_REQUESTS" || request.error.data?.code === "BAD_REQUEST"
              ? request.error.message
              : "We couldn't send a reset link right now. Please try again."}
          </p>
        )}

        <label className={authFieldClass}>
          <UserRound className="size-4 shrink-0 text-brand-blue" aria-hidden />
          <span className="sr-only">Work email</span>
          <input
            type="email"
            name="email"
            autoComplete="username"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="work e-mail"
            className={authInputClass}
          />
        </label>

        <button type="submit" disabled={request.isPending} className={authButtonClass}>
          {request.isPending ? "SENDING…" : "SEND RESET LINK"}
        </button>

        <p className="pt-2">{backLink}</p>
      </form>
    </AuthLayout>
  );
}
