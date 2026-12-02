import type { CSSProperties, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/lib/trpc";
import { tornEdgePolygon } from "./torn-edge";

const tornEdgeStyle = { "--torn-edge": tornEdgePolygon("left") } as CSSProperties;

/** Branded frame shared by the sign-in, forgot-password and reset-password pages. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const trpc = useTRPC();
  const branding = useQuery(trpc.auth.branding.queryOptions());
  const identity = branding.data;
  // Sets the uploaded hero for the login-* classes in index.css (plain brand colour when none is set).
  const heroStyle = identity?.heroImageUrl
    ? ({ "--login-hero": `url(${JSON.stringify(identity.heroImageUrl)})` } as CSSProperties)
    : undefined;

  return (
    <div className="login-backdrop relative flex min-h-screen items-center justify-center p-4 md:p-10" style={heroStyle}>
      <div className="absolute inset-0 bg-brand-navy/80 backdrop-blur-sm" aria-hidden />

      <div className="login-frame relative flex w-full max-w-5xl flex-col-reverse overflow-hidden shadow-[0_30px_60px_rgba(0,0,0,0.55)] md:aspect-[3/2] md:flex-row">
        <div className="absolute inset-0 bg-gradient-to-t from-brand-navy/85 via-brand-navy/20 to-transparent" aria-hidden />
        <div className="login-photo relative flex min-h-56 items-end p-8 md:flex-1 md:p-12">
          <div className="absolute inset-0 bg-gradient-to-t from-brand-navy/85 via-brand-navy/20 to-transparent md:hidden" aria-hidden />
          <div className="relative font-display text-white [text-shadow:0_2px_8px_rgba(0,0,0,0.4)]">
            <p className="text-2xl font-extrabold leading-tight tracking-wide sm:text-4xl">{identity?.brandName ?? "Organization"}</p>
            <div className="mt-3 h-[3px] w-16 bg-brand-red" aria-hidden />
            <p className="mt-3 text-sm font-semibold tracking-[0.14em] sm:text-base">{identity?.tagline ?? "Customer Relationship Management"}</p>
          </div>
        </div>

        {/* Torn-paper panel; the drop shadow sits on the wrapper because clip-path clips its own shadow. */}
        <div className="relative z-10 md:w-[46%] md:drop-shadow-[-6px_0_8px_rgba(0,0,0,0.3)]" style={tornEdgeStyle}>
          <div className="torn-panel flex h-full flex-col bg-white px-8 pb-6 pt-12 sm:px-12 md:pl-[16%] md:pr-12">
            <div className="flex flex-1 items-center justify-center">
              <div className="w-full max-w-xs">
                {identity?.logoUrl ? (
                  <img src={identity.logoUrl} alt={identity.organizationName} className="mb-8 max-h-24 w-full max-w-[260px] object-contain object-left" />
                ) : (
                  <p className="mb-8 font-display text-xl font-bold text-brand-navy">{identity?.brandName ?? "Organization"}</p>
                )}
                {children}
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}

/** Pill-shaped input row used on the auth pages. */
export const authFieldClass =
  "flex items-center gap-3 rounded-full bg-brand-tint px-4 py-2.5 focus-within:ring-2 focus-within:ring-brand-blue";
export const authInputClass = "w-full bg-transparent text-sm text-brand-navy placeholder:text-brand-navy/60 focus:outline-none";
export const authButtonClass =
  "rounded-full bg-brand-navy px-8 py-2.5 font-display text-sm font-bold tracking-[0.12em] text-white shadow-md transition hover:bg-brand-navy-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-70";
