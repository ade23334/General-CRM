/**
 * Permission catalogue. The seed creates these rows; roles are granted subsets of them.
 * Checked on the server by permissionProcedure(); the web app only uses them to hide UI.
 */
export const PERMISSIONS = {
  "users.read": "View users",
  "users.manage": "Create, edit and deactivate users",
  "roles.manage": "Manage groups, employee types and individual permission exceptions",
  "branches.manage": "Create and edit branches and departments",
  "data.all_branches": "See and act on records in every branch (otherwise only the user's branches)",
  "leads.read": "View leads",
  "leads.manage": "Create, edit, assign and convert leads",
  "customers.read": "View customers",
  "customers.manage": "Create and edit customers, contacts, addresses and tags",
  "customers.identifiers": "Add and reveal customer identity numbers",
  "opportunities.read": "View opportunities",
  "opportunities.manage": "Create and edit opportunities",
  "tasks.read": "View tasks",
  "tasks.manage": "Create and edit tasks",
  "communications.send": "Send customer communications",
  "campaigns.manage": "Create and run campaigns",
  "support.read": "View support tickets",
  "support.manage": "Create and handle support tickets",
  "documents.read": "View customer documents",
  "documents.manage": "Upload and verify customer documents",
  "reports.read": "View reports",
  "settings.manage": "Change institution settings, lead sources, pipeline stages and tags",
  "audit.read": "View the audit log",
  "integrations.manage": "View and retry LMS integration events and customer links",
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];
