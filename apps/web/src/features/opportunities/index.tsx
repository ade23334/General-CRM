import { Route, Routes } from "react-router-dom";
import CreateOpportunityPage from "./CreateOpportunityPage";
import OpportunitiesPage from "./OpportunitiesPage";
import OpportunityDetailPage from "./OpportunityDetailPage";

// Module entry point: owns every route under /opportunities.
export default function Module() {
  return (
    <Routes>
      <Route index element={<OpportunitiesPage />} />
      <Route path="new" element={<CreateOpportunityPage />} />
      <Route path=":id" element={<OpportunityDetailPage />} />
    </Routes>
  );
}
