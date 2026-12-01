import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { ErrorNotice, PageHeader } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import CustomersReport from "./CustomersReport";
import LeadsReport from "./LeadsReport";
import PortfolioReport from "./PortfolioReport";
import MessagingReport from "./MessagingReport";
import PipelineReport from "./PipelineReport";
import { ReportFilters, useReportFilters } from "./shared";
import StaffReport from "./StaffReport";
import SummaryReport from "./SummaryReport";
import SupportReport from "./SupportReport";

// Each tab needs reports.read (checked by the menu and the API) plus the data it reports on.
const TABS = [
  { path: "", label: "Summary", needs: [] as string[] },
  { path: "leads", label: "Leads", needs: ["leads.read"] },
  { path: "pipeline", label: "Sales pipeline", needs: ["opportunities.read"] },
  { path: "portfolio", label: "Loan portfolio", needs: ["customers.read"] },
  { path: "customers", label: "Customers & activity", needs: ["customers.read", "tasks.read"] },
  { path: "staff", label: "Staff", needs: ["leads.read", "opportunities.read", "tasks.read"] },
  { path: "service", label: "Customer service", needs: ["support.read"] },
  { path: "messaging", label: "Messaging & campaigns", needs: ["communications.read", "campaigns.read"] },
];

export default function ReportsModule() {
  const can = useCan();
  const filters = useReportFilters();
  const { search } = useLocation();
  const tabs = TABS.filter((t) => t.needs.length === 0 || t.needs.some(can));
  const allowed = (path: string) => tabs.some((t) => t.path === path);

  if (!can("reports.read")) return <Navigate to="/" replace />;

  return (
    <div className="print:text-[12px]">
      <div className="print:hidden">
        <PageHeader title="Reports" description="Performance across leads, sales, staff and messaging for any period and branch." />
      </div>
      <ReportFilters filters={filters} />
      {filters.error && <ErrorNotice error={{ message: filters.error }} className="mb-5" />}

      {/* Tabs keep the chosen period and branch (the query string) when switching reports. */}
      <nav className="mb-6 flex gap-6 overflow-x-auto border-b border-line text-[15px] print:hidden" aria-label="Reports">
        {tabs.map((t) => (
          <NavLink
            key={t.path}
            to={{ pathname: `/reports${t.path ? `/${t.path}` : ""}`, search }}
            end
            className={({ isActive }) =>
              cn(
                "-mb-px whitespace-nowrap border-b-2 pb-2.5 transition-colors",
                isActive ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>

      <Routes>
        <Route index element={<SummaryReport filters={filters} />} />
        {allowed("leads") && <Route path="leads" element={<LeadsReport filters={filters} />} />}
        {allowed("pipeline") && <Route path="pipeline" element={<PipelineReport filters={filters} />} />}
        {allowed("portfolio") && <Route path="portfolio" element={<PortfolioReport filters={filters} />} />}
        {allowed("customers") && <Route path="customers" element={<CustomersReport filters={filters} />} />}
        {allowed("staff") && <Route path="staff" element={<StaffReport filters={filters} />} />}
        {allowed("service") && <Route path="service" element={<SupportReport filters={filters} />} />}
        {allowed("messaging") && <Route path="messaging" element={<MessagingReport filters={filters} />} />}
        <Route path="*" element={<Navigate to={{ pathname: "/reports", search }} replace />} />
      </Routes>
    </div>
  );
}
