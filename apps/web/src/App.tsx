import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout";
import { navItems } from "./components/layout/nav";
import ForgotPasswordPage from "./features/auth/ForgotPasswordPage";
import LoginPage from "./features/auth/LoginPage";
import ResetPasswordPage from "./features/auth/ResetPasswordPage";
import RequireAuth from "./features/auth/RequireAuth";
import PlaceholderPage from "./pages/PlaceholderPage";
import { useTRPC } from "./lib/trpc";
import { Spinner } from "./components/ui";

// Each module is its own download, fetched the first time someone opens it (keeps the first load small).
const AuditModule = lazy(() => import("./features/audit"));
const BranchesModule = lazy(() => import("./features/branches"));
const CampaignsModule = lazy(() => import("./features/campaigns"));
const CustomersModule = lazy(() => import("./features/customers"));
const DashboardPage = lazy(() => import("./features/dashboard/DashboardPage"));
const DocumentsModule = lazy(() => import("./features/documents"));
const LeadsModule = lazy(() => import("./features/leads"));
const LmsModule = lazy(() => import("./features/lms"));
const NotificationsModule = lazy(() => import("./features/notifications"));
const OmnichannelModule = lazy(() => import("./features/omnichannel"));
const OpportunitiesModule = lazy(() => import("./features/opportunities"));
const ReportsModule = lazy(() => import("./features/reports"));
const SettingsModule = lazy(() => import("./features/settings"));
const SupportModule = lazy(() => import("./features/support"));
const TasksModule = lazy(() => import("./features/tasks"));
const UsersModule = lazy(() => import("./features/users"));
const WorkflowsModule = lazy(() => import("./features/workflows"));

/** Shows a spinner while a module's code downloads. */
const page = (Module: LazyExoticComponent<ComponentType>) => (
  <Suspense fallback={<Spinner />}>
    <Module />
  </Suspense>
);

// Modules that are built own their base path; the rest show a placeholder until they exist.
const modules: Record<string, LazyExoticComponent<ComponentType>> = {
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
          <Route index element={page(DashboardPage)} />
          {/* Every signed-in user has notifications, so it's routed outside the permission-filtered menu. */}
          <Route path="notifications/*" element={page(NotificationsModule)} />
          {navItems
            .filter((item) => item.path !== "/")
            .map((item) => {
              const Module = modules[item.path];
              return (
                <Route
                  key={item.path}
                  path={`${item.path.slice(1)}/*`}
                  element={Module ? page(Module) : <PlaceholderPage title={item.label} />}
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
