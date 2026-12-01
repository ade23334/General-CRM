import { Navigate, Route, Routes } from "react-router-dom";
import DocumentDetail from "./DocumentDetail";
import DocumentList from "./DocumentList";

export default function DocumentsModule() {
  return (
    <Routes>
      <Route index element={<DocumentList />} />
      <Route path=":id" element={<DocumentDetail />} />
      <Route path="*" element={<Navigate to="/documents" replace />} />
    </Routes>
  );
}
