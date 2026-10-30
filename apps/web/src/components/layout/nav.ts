import {
  Briefcase,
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
      { label: "Leads", path: "/leads", icon: UserPlus },
      { label: "Customers", path: "/customers", icon: Users },
      { label: "Opportunities", path: "/opportunities", icon: Briefcase },
      { label: "Tasks", path: "/tasks", icon: SquareCheckBig },
    ],
  },
  {
    label: "Engagement",
    items: [
      { label: "Communications", path: "/communications", icon: MessageSquare },
      { label: "Campaigns", path: "/campaigns", icon: Megaphone },
      { label: "Support", path: "/support", icon: LifeBuoy },
      { label: "Documents", path: "/documents", icon: FileText },
    ],
  },
  { label: "Insights", items: [{ label: "Reports", path: "/reports", icon: ChartColumn }] },
  {
    label: "Administration",
    items: [
      { label: "Users & roles", path: "/users", icon: ShieldCheck },
      { label: "Branches", path: "/branches", icon: Building2 },
      { label: "Audit log", path: "/audit", icon: ScrollText },
      { label: "Settings", path: "/settings", icon: Settings },
    ],
  },
];

export const navItems = navGroups.flatMap((g) => g.items);
