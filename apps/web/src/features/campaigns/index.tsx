import { Navigate, Route, Routes } from "react-router-dom";
import CampaignDetail from "./CampaignDetail";
import CampaignForm from "./CampaignForm";
import CampaignList from "./CampaignList";

export default function CampaignsModule() {
  return (
    <Routes>
      <Route index element={<CampaignList />} />
      <Route path="new" element={<CampaignForm />} />
      <Route path=":id/edit" element={<CampaignForm />} />
      <Route path=":id" element={<CampaignDetail />} />
      <Route path="*" element={<Navigate to="/campaigns" replace />} />
    </Routes>
  );
}
