import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout";
import { navItems } from "./components/layout/nav";
import AuditModule from "./features/audit";
import ForgotPasswordPage from "./features/auth/ForgotPasswordPage";
import LoginPage from "./features/auth/LoginPage";
import ResetPasswordPage from "./features/auth/ResetPasswordPage";
import RequireAuth from "./features/auth/RequireAuth";
import BranchesModule from "./features/branches";
import CampaignsModule from "./features/campaigns";
import CustomersModule from "./features/customers";
import DashboardPage from "./features/dashboard/DashboardPage";
import DocumentsModule from "./features/documents";
import LeadsModule from "./features/leads";
import LmsModule from "./features/lms";
import NotificationsModule from "./features/notifications";
import OmnichannelModule from "./features/omnichannel";
import OpportunitiesModule from "./features/opportunities";
import ReportsModule from "./features/reports";
import SupportModule from "./features/support";
import SettingsModule from "./features/settings";
import TasksModule from "./features/tasks";
import UsersModule from "./features/users";
import WorkflowsModule from "./features/workflows";
import PlaceholderPage from "./pages/PlaceholderPage";
import { useTRPC } from "./lib/trpc";

// Modules that are built own their base path; the rest show a placeholder until they exist.
const modules: Record<string, () => React.JSX.Element> = {
  "/leads": LeadsModule,
  "/customers": CustomersModule,
  "/campaigns": CampaignsModule,
  "/omnichannel": OmnichannelModule,
  "/opportunities": OpportunitiesModule,
  "/tasks": TasksModule,
  "/reports": ReportsModule,
  "/support": SupportModule,
  "/documents": DocumentsModule,
  "/users": UsersModule,
  "/branches": BranchesModule,
  "/settings": SettingsModule,
  "/audit": AuditModule,
  "/integrations": LmsModule,
  "/workflows": WorkflowsModule,
};

export default function App() {
  return (
    <BrowserRouter>
      <BrandTheme />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          {/* Every signed-in user has notifications, so it's routed outside the permission-filtered menu. */}
          <Route path="notifications/*" element={<NotificationsModule />} />
          {navItems
            .filter((item) => item.path !== "/")
            .map((item) => {
              const Module = modules[item.path];
              return (
                <Route
                  key={item.path}
                  path={`${item.path.slice(1)}/*`}
                  element={Module ? <Module /> : <PlaceholderPage title={item.label} />}
                />
              );
            })}
        </Route>
        <Route path="/communications/*" element={<Navigate to="/omnichannel" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

function BrandTheme() {
  const trpc = useTRPC();
  const branding = useQuery(trpc.auth.branding.queryOptions());
  useEffect(() => {
    if (!branding.data) return;
    document.documentElement.style.setProperty("--org-brand-primary", branding.data.primaryColor);
    document.documentElement.style.setProperty("--org-brand-accent", branding.data.accentColor);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", branding.data.primaryColor);
    document.title = `${branding.data.brandName} CRM`;
  }, [branding.data]);
  return null;
}
