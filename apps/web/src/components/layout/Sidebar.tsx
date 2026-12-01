import { NavLink } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { navGroups } from "./nav";

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export default function Sidebar({ collapsed, onToggleCollapsed, mobileOpen, onCloseMobile }: SidebarProps) {
  const trpc = useTRPC();
  const branding = useQuery(trpc.auth.branding.queryOptions());
  const can = useCan();
  const groups = navGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || can(i.permission)) }))
    .filter((g) => g.items.length > 0);

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={onCloseMobile} aria-hidden />}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-white transition-[width,transform] duration-200",
          "lg:sticky lg:top-0 lg:h-screen lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          collapsed && "lg:w-[72px]",
        )}
        aria-label="Main navigation"
      >
        <div className={cn("flex h-16 shrink-0 items-center gap-3 border-b border-line px-5 short:h-12", collapsed && "lg:justify-center lg:px-0")}>
          {branding.data?.logoUrl ? (
            <img src={branding.data.logoUrl} alt={branding.data.organizationName} className={cn("max-h-12 w-[196px] object-contain object-left", collapsed && "lg:hidden")} />
          ) : (
            <span className={cn("truncate font-display text-sm font-bold text-navy", collapsed && "lg:hidden")}>{branding.data?.brandName ?? "Organization"}</span>
          )}
          <div
            className={cn(
              "hidden size-10 shrink-0 place-items-center rounded-lg bg-navy font-display text-xs font-extrabold tracking-wide text-white",
              collapsed && "lg:grid",
            )}
            aria-hidden
          >
            {branding.data?.shortName ?? "ORG"}
          </div>
          <button onClick={onCloseMobile} className="ml-auto text-ink-muted lg:hidden" aria-label="Close menu">
            <X className="size-5" />
          </button>
        </div>

        {/* On shorter screens the menu is compact (group titles become dividers) so it fits without scrolling. */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 short:py-2">
          {groups.map((group) => (
            <div key={group.label} className="mb-5 short:mb-1 short:border-b short:border-line short:pb-1 short:last:mb-0 short:last:border-b-0">
              <p
                className={cn(
                  "mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted/80 short:sr-only",
                  collapsed && "lg:sr-only",
                )}
              >
                {group.label}
              </p>
              <ul className="space-y-0.5 short:space-y-0">
                {group.items.map(({ label, path, icon: Icon }) => (
                  <li key={path}>
                    <NavLink
                      to={path}
                      end={path === "/"}
                      onClick={onCloseMobile}
                      title={collapsed ? label : undefined}
                      className={({ isActive }) =>
                        cn(
                          "relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors short:py-1",
                          collapsed && "lg:justify-center lg:px-0",
                          isActive
                            ? "bg-brand-tint text-navy before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-brand-red"
                            : "text-ink-muted hover:bg-surface hover:text-ink",
                        )
                      }
                    >
                      <Icon className="size-[18px] shrink-0" aria-hidden />
                      <span className={cn(collapsed && "lg:sr-only")}>{label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="hidden border-t border-line p-3 short:p-1.5 lg:block">
          <button
            onClick={onToggleCollapsed}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-ink-muted hover:bg-surface hover:text-ink short:py-1.5",
              collapsed && "justify-center px-0",
            )}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : undefined}
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>
    </>
  );
}
