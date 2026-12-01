/**
 * Permission catalogue. The seed creates these rows; roles are granted subsets of them.
 * Checked on the server by permissionProcedure(); the web app only uses them to hide UI.
 */
export const PERMISSIONS = {
  "users.read": "View users",
  "users.manage": "Create, edit and deactivate users",
  "roles.manage": "Manage roles, groups and individual permission exceptions",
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
  "communications.read": "View the omnichannel inbox, message history and call logs",
  "communications.send": "Send SMS and WhatsApp messages and reply to conversations",
  "communications.bulk": "Create bulk SMS sends",
  "communications.approve": "Approve or reject large bulk sends created by someone else",
  "communications.manage": "Manage message templates, opt-outs and channel settings",
  "campaigns.read": "View campaigns and their results",
  "campaigns.manage": "Plan, edit and run campaigns, and send their messages",
  "campaigns.approve": "Approve or reject campaigns created by someone else",
  "support.read": "View support tickets",
  "support.manage": "Create and handle support tickets",
  "documents.read": "View and download customer documents",
  "documents.manage": "Upload, replace and archive customer documents",
  "documents.verify": "Verify or reject documents uploaded by someone else",
  "documents.dispose": "Permanently delete document files that are past their retention date",
  "notifications.manage": "See notification delivery failures for everyone and retry them",
  "reports.read": "View reports",
  "settings.manage": "Change institution settings, lead sources, pipeline stages and tags",
  "audit.read": "View the audit log",
  "workflows.read": "View automation workflows and their run history",
  "workflows.manage": "Create and edit workflows, submit them for approval, pause, resume, archive and retry runs",
  "workflows.approve": "Approve or reject workflows submitted by someone else",
  "integrations.manage": "View and retry LMS integration events and customer links",
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];
