import { Route, Routes } from "react-router-dom";
import LeadDetail from "./LeadDetail";
import LeadList from "./LeadList";
import NewLead from "./NewLead";

export default function LeadsModule() {
  return (
    <Routes>
      <Route index element={<LeadList />} />
      <Route path="new" element={<NewLead />} />
      <Route path=":id" element={<LeadDetail />} />
    </Routes>
  );
}
