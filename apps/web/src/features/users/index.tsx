import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { PageHeader } from "@/components/ui";
import { TabNav } from "../settings/shared";
import EmployeeTypesTab from "./EmployeeTypesTab";
import GroupsTab from "./GroupsTab";
import PermissionsTab from "./PermissionsTab";
import UserDetail from "./UserDetail";
import UsersList from "./UsersList";

const TABS = [
  { to: "/users", label: "Users", end: true },
  { to: "/users/groups", label: "Groups" },
  { to: "/users/employee-types", label: "Employee types" },
  { to: "/users/permissions", label: "Permissions" },
];

const tab = (content: ReactNode) => (
  <>
    <TabNav tabs={TABS} />
    {content}
  </>
);

export default function UsersModule() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Users & roles" description="Who can sign in, where they work and what they're allowed to do." />
      <Routes>
        <Route index element={tab(<UsersList />)} />
        <Route path="groups" element={tab(<GroupsTab />)} />
        {/* Old link: the Roles tab is now called Groups. */}
        <Route path="roles" element={<Navigate to="/users/groups" replace />} />
        <Route path="employee-types" element={tab(<EmployeeTypesTab />)} />
        <Route path="permissions" element={tab(<PermissionsTab />)} />
        <Route path=":id" element={<UserDetail />} />
      </Routes>
    </div>
  );
}
