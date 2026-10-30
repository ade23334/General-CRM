import { Route, Routes } from "react-router-dom";
import AuditLogPage from "./AuditLogPage";

// Module entry point: owns every route under /audit.
export default function Module() {
  return (
    <Routes>
      <Route index element={<AuditLogPage />} />
    </Routes>
  );
}
