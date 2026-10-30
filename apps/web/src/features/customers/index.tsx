import { Route, Routes } from "react-router-dom";
import CustomerDetail from "./detail/CustomerDetail";
import CustomerList from "./CustomerList";
import NewCustomer from "./NewCustomer";

export default function CustomersModule() {
  return (
    <Routes>
      <Route index element={<CustomerList />} />
      <Route path="new" element={<NewCustomer />} />
      <Route path=":id/*" element={<CustomerDetail />} />
    </Routes>
  );
}
