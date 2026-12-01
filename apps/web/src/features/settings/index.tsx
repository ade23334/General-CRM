import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { Building, ClipboardCheck, FileText, Kanban, LifeBuoy, ListChecks, Package, Signpost, Tags, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { cn } from "@/lib/utils";
import JourneySection from "./JourneySection";
import LeadSourcesSection from "./LeadSourcesSection";
import ListsSection from "./ListsSection";
import OrganizationSection from "./OrganizationSection";
import PipelineSection from "./PipelineSection";
import ServiceDetailPage from "./ServiceDetailPage";
import ServicesSection from "./ServicesSection";
import DocumentsSection from "./DocumentsSection";
import SupportSection from "./SupportSection";
import TagsSection from "./TagsSection";

interface MenuItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const MENU: { group: string; items: MenuItem[] }[] = [
  { group: "Institution", items: [{ to: "/settings", label: "Institution profile", icon: Building, end: true }] },
  {
    group: "Sales",
    items: [
      { to: "/settings/services", label: "Services", icon: Package },
      { to: "/settings/journey", label: "Lead journey", icon: ClipboardCheck },
      { to: "/settings/lead-sources", label: "Lead sources", icon: Signpost },
      { to: "/settings/pipeline", label: "Pipeline stages", icon: Kanban },
    ],
  },
  {
    group: "Lists",
    items: [
      { to: "/settings/lists", label: "Dropdown lists", icon: ListChecks },
      { to: "/settings/tags", label: "Tags", icon: Tags },
    ],
  },
  {
    group: "Support & documents",
    items: [
      { to: "/settings/support", label: "Ticket deadlines & categories", icon: LifeBuoy },
      { to: "/settings/documents", label: "Document types & retention", icon: FileText },
    ],
  },
];

function SettingsMenu() {
  return (
    <nav aria-label="Settings sections" className="rounded-xl border border-line bg-white p-2 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:sticky lg:top-24">
      {MENU.map((g) => (
        <div key={g.group} className="py-1">
          <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted/80">{g.group}</p>
          <ul className="grid gap-0.5 sm:grid-cols-2 lg:grid-cols-1">
            {g.items.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      isActive ? "bg-brand-tint text-navy" : "text-ink-muted hover:bg-surface hover:text-ink",
                    )
                  }
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default function SettingsModule() {
  return (
    <div className="mx-auto max-w-[1280px]">
      <PageHeader title="Settings" description="Institution-wide configuration: services, the lead journey and the lists officers pick from." />
      <div className="grid items-start gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <SettingsMenu />
        <div className="min-w-0">
          <Routes>
            <Route index element={<OrganizationSection />} />
            <Route path="services" element={<ServicesSection />} />
            <Route path="services/:id" element={<ServiceDetailPage />} />
            <Route path="journey" element={<JourneySection />} />
            <Route path="lead-sources" element={<LeadSourcesSection />} />
            <Route path="pipeline" element={<PipelineSection />} />
            <Route path="lists" element={<ListsSection />} />
            <Route path="lists/:listKey" element={<ListsSection />} />
            <Route path="tags" element={<TagsSection />} />
            <Route path="support" element={<SupportSection />} />
            <Route path="documents" element={<DocumentsSection />} />
            <Route path="*" element={<Navigate to="/settings" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
