import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { EventList, RunList, RunTrace } from "./Runs";
import WorkflowDetail from "./WorkflowDetail";
import WorkflowEditor from "./WorkflowEditor";
import WorkflowList from "./WorkflowList";

function Tabs() {
  const tabs = [
    { to: "/workflows", label: "Workflows", end: true },
    { to: "/workflows/runs", label: "Runs" },
    { to: "/workflows/events", label: "Events" },
  ];
  return (
    <nav className="mb-5 flex gap-6 overflow-x-auto border-b border-line text-[15px]" aria-label="Automation sections">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => cn("-mb-px whitespace-nowrap border-b-2 pb-2.5", isActive ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink")}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function WorkflowsModule() {
  const can = useCan();
  const navigate = useNavigate();
  const header = (
    <>
      <PageHeader
        title="Automation"
        description="Rules that act automatically when something happens. Every change is approved by a second person, and every run is recorded."
        actions={
          can("workflows.manage") && (
            <Button onClick={() => navigate("/workflows/new")}>
              <Plus className="size-4" aria-hidden /> New workflow
            </Button>
          )
        }
      />
      <Tabs />
    </>
  );
  return (
    <div className="mx-auto max-w-[1200px]">
      <Routes>
        <Route index element={<>{header}<WorkflowList /></>} />
        <Route path="runs" element={<>{header}<RunList /></>} />
        <Route path="events" element={<>{header}<EventList /></>} />
        <Route path="runs/:runId" element={<RunTrace />} />
        <Route path="new" element={can("workflows.manage") ? <WorkflowEditor /> : <Navigate to="/workflows" replace />} />
        <Route path=":id/edit" element={can("workflows.manage") ? <WorkflowEditor /> : <Navigate to="/workflows" replace />} />
        <Route path=":id" element={<WorkflowDetail />} />
        <Route path="*" element={<Navigate to="/workflows" replace />} />
      </Routes>
    </div>
  );
}
