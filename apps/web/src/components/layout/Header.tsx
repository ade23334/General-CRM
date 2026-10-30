import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronRight, CircleHelp, LogOut, Menu, Search } from "lucide-react";
import { useTRPC } from "@/lib/trpc";
import { navItems } from "./nav";

function UserMenu() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const me = useQuery(trpc.auth.me.queryOptions());
  const logout = useMutation(
    trpc.auth.logout.mutationOptions({
      onSettled: () => queryClient.resetQueries(trpc.auth.me.queryFilter()),
    }),
  );
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const user = me.data;
  const initials = user ? `${user.firstName[0] ?? ""}${user.lastName[0] ?? ""}`.toUpperCase() : "";

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="grid size-10 place-items-center rounded-full bg-brand-tint text-sm font-semibold text-navy hover:bg-[#d8e3ef]"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
      >
        {initials}
      </button>
      {open && user && (
        <div role="menu" className="absolute right-0 mt-2 w-60 rounded-xl border border-line bg-white p-1.5 shadow-lg">
          <div className="px-3 py-2">
            <p className="text-sm font-semibold text-ink">
              {user.firstName} {user.lastName}
            </p>
            <p className="truncate text-xs text-ink-muted">{user.email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <button
            role="menuitem"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink hover:bg-surface"
          >
            <LogOut className="size-4 text-ink-muted" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export default function Header({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const location = useLocation();
  const searchRef = useRef<HTMLInputElement>(null);
  const current = navItems.find((i) => (i.path === "/" ? location.pathname === "/" : location.pathname.startsWith(i.path)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-4 border-b border-line bg-white px-4 sm:px-6 lg:px-8">
      <button onClick={onOpenMobileNav} className="text-ink-muted lg:hidden" aria-label="Open menu">
        <Menu className="size-5" />
      </button>

      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[15px]">
        <span className="hidden text-ink-muted sm:inline">Workspace</span>
        <ChevronRight className="hidden size-4 text-ink-muted sm:block" aria-hidden />
        <span className="truncate font-medium text-ink">{current?.label ?? "Workspace"}</span>
      </nav>

      <div className="ml-auto flex items-center gap-2 sm:gap-4">
        <label className="hidden h-10 w-72 items-center gap-2.5 rounded-lg border border-line bg-white px-3 focus-within:border-navy/40 focus-within:ring-2 focus-within:ring-navy/10 md:flex xl:w-96">
          <Search className="size-[18px] text-ink-muted" aria-hidden />
          <span className="sr-only">Search</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search leads, customers, tasks…"
            className="w-full bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-line px-1.5 text-[11px] text-ink-muted">Ctrl K</kbd>
        </label>

        <button className="grid size-9 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-ink" aria-label="Help">
          <CircleHelp className="size-5" />
        </button>
        <button
          className="relative grid size-9 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-ink"
          aria-label="Notifications (unread)"
        >
          <Bell className="size-5" />
          <span className="absolute right-2 top-1.5 size-2 rounded-full bg-brand-red ring-2 ring-white" />
        </button>
        <div className="hidden h-8 w-px bg-line sm:block" aria-hidden />
        <UserMenu />
      </div>
    </header>
  );
}
