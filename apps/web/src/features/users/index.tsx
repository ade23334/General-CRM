import { Route, Routes } from "react-router-dom";
import { PageHeader } from "@/components/ui";
import { TabNav } from "../settings/shared";
import RolesTab from "./RolesTab";
import UserDetail from "./UserDetail";
import UsersList from "./UsersList";

const TABS = [
  { to: "/users", label: "Users", end: true },
  { to: "/users/roles", label: "Roles" },
];

export default function UsersModule() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Users & roles" description="Who can sign in, where they work and what they're allowed to do." />
      <Routes>
        <Route
          index
          element={
            <>
              <TabNav tabs={TABS} />
              <UsersList />
            </>
          }
        />
        <Route
          path="roles"
          element={
            <>
              <TabNav tabs={TABS} />
              <RolesTab />
            </>
          }
        />
        <Route path=":id" element={<UserDetail />} />
      </Routes>
    </div>
  );
}
