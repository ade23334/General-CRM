import { Navigate, Route, Routes } from "react-router-dom";
import TicketDetail from "./TicketDetail";
import TicketList from "./TicketList";

export default function SupportModule() {
  return (
    <Routes>
      <Route index element={<TicketList />} />
      <Route path=":id" element={<TicketDetail />} />
      <Route path="*" element={<Navigate to="/support" replace />} />
    </Routes>
  );
}
