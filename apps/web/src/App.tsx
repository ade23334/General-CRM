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
import LeadsModule from "./features/leads";
import LmsModule from "./features/lms";
import OmnichannelModule from "./features/omnichannel";
import OpportunitiesModule from "./features/opportunities";
import SettingsModule from "./features/settings";
import TasksModule from "./features/tasks";
import UsersModule from "./features/users";
import PlaceholderPage from "./pages/PlaceholderPage";

// Modules that are built own their base path; the rest show a placeholder until they exist.
const modules: Record<string, () => React.JSX.Element> = {
  "/leads": LeadsModule,
  "/customers": CustomersModule,
  "/campaigns": CampaignsModule,
  "/omnichannel": OmnichannelModule,
  "/opportunities": OpportunitiesModule,
  "/tasks": TasksModule,
  "/users": UsersModule,
  "/branches": BranchesModule,
  "/settings": SettingsModule,
  "/audit": AuditModule,
  "/integrations": LmsModule,
};

export default function App() {
  return (
    <BrowserRouter>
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
