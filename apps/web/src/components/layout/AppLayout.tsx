import { useState } from "react";
import { Outlet } from "react-router-dom";
import Header from "./Header";
import IdleTimeout from "./IdleTimeout";
import Sidebar from "./Sidebar";

const COLLAPSED_KEY = "mfcrm.sidebarCollapsed";

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, prev ? "0" : "1");
      } catch {
        // Preference just won't persist.
      }
      return !prev;
    });
  }

  return (
    <div className="flex min-h-screen bg-surface print:block print:bg-white">
      {/* Navigation is left off printed pages (reports print as clean documents). */}
      <div className="contents print:hidden">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="contents print:hidden">
          <Header onOpenMobileNav={() => setMobileOpen(true)} />
        </div>
        <main className="flex-1 px-4 py-8 sm:px-6 lg:px-8 print:p-0">
          <Outlet />
        </main>
      </div>
      <IdleTimeout />
    </div>
  );
}
