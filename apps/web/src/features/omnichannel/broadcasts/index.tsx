import { Route, Routes } from "react-router-dom";
import BroadcastDetail from "./BroadcastDetail";
import BroadcastList from "./BroadcastList";
import NewBroadcast from "./NewBroadcast";

// Bulk SMS pages, mounted by the omnichannel module under /omnichannel/bulk/*.
export default function BroadcastsSection() {
  return (
    <Routes>
      <Route index element={<BroadcastList />} />
      <Route path="new" element={<NewBroadcast />} />
      <Route path=":id" element={<BroadcastDetail />} />
    </Routes>
  );
}
