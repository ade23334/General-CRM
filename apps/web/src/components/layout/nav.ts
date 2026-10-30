import {
  Briefcase,
  Cable,
  Building2,
  ChartColumn,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldCheck,
  SquareCheckBig,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  path: string;
  /** Hidden from users without this permission. The API enforces access regardless. */
  permission?: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  { label: "Overview", items: [{ label: "Dashboard", path: "/", icon: LayoutDashboard }] },
  {
    label: "Sales",
    items: [
      { label: "Leads", path: "/leads", permission: "leads.read", icon: UserPlus },
      { label: "Customers", path: "/customers", permission: "customers.read", icon: Users },
      { label: "Opportunities", path: "/opportunities", permission: "opportunities.read", icon: Briefcase },
      { label: "Tasks", path: "/tasks", permission: "tasks.read", icon: SquareCheckBig },
    ],
  },
  {
    label: "Engagement",
    items: [
      { label: "Communications", path: "/communications", permission: "communications.send", icon: MessageSquare },
      { label: "Campaigns", path: "/campaigns", permission: "campaigns.manage", icon: Megaphone },
      { label: "Support", path: "/support", permission: "support.read", icon: LifeBuoy },
      { label: "Documents", path: "/documents", permission: "documents.read", icon: FileText },
    ],
  },
  { label: "Insights", items: [{ label: "Reports", path: "/reports", permission: "reports.read", icon: ChartColumn }] },
  {
    label: "Administration",
    items: [
      { label: "Users & roles", path: "/users", permission: "users.read", icon: ShieldCheck },
      { label: "Branches", path: "/branches", permission: "branches.manage", icon: Building2 },
      { label: "Audit log", path: "/audit", permission: "audit.read", icon: ScrollText },
      { label: "LMS integration", path: "/integrations", permission: "integrations.manage", icon: Cable },
      { label: "Settings", path: "/settings", permission: "settings.manage", icon: Settings },
    ],
  },
];

export const navItems = navGroups.flatMap((g) => g.items);
