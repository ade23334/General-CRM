import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { PageHeader } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import BroadcastsSection from "./broadcasts";
import CallsPage from "./CallsPage";
import ChannelsPage from "./ChannelsPage";
import InboxPage from "./inbox/InboxPage";
import OptOutsPage from "./OptOutsPage";
import TemplatesPage from "./TemplatesPage";

export default function Module() {
  const can = useCan();
  const tabs = [
    { to: "/omnichannel", label: "Inbox", end: true, show: true },
    { to: "/omnichannel/calls", label: "Calls", show: true },
    { to: "/omnichannel/bulk", label: "Bulk SMS", show: can("communications.bulk") || can("communications.approve") },
    { to: "/omnichannel/templates", label: "Templates", show: true },
    { to: "/omnichannel/opt-outs", label: "Opt-outs", show: true },
    { to: "/omnichannel/channels", label: "Channels", show: true },
  ].filter((t) => t.show);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader title="Omnichannel" description="SMS and WhatsApp conversations, calls and bulk messaging in one place." />
      <nav className="mb-6 flex gap-6 overflow-x-auto overflow-y-hidden border-b border-line text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Omnichannel sections">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn("-mb-px whitespace-nowrap border-b-2 pb-3 pt-1 transition-colors", isActive ? "border-navy font-semibold text-navy" : "border-transparent text-ink-muted hover:border-line hover:text-ink")
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<InboxPage />} />
        <Route path="calls" element={<CallsPage />} />
        <Route path="bulk/*" element={can("communications.bulk") || can("communications.approve") ? <BroadcastsSection /> : <Navigate to="/omnichannel" replace />} />
        <Route path="templates" element={<TemplatesPage />} />
        <Route path="opt-outs" element={<OptOutsPage />} />
        <Route path="channels" element={<ChannelsPage />} />
        <Route path="*" element={<Navigate to="/omnichannel" replace />} />
      </Routes>
    </div>
  );
}
