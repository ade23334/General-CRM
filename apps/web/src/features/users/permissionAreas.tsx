import { PERMISSIONS, type PermissionCode } from "@mfcrm/contracts";

export const AREA_LABELS: Record<string, string> = {
  users: "Users",
  roles: "Groups & permissions",
  branches: "Branches",
  data: "Data access",
  leads: "Leads",
  customers: "Customers",
  opportunities: "Opportunities",
  tasks: "Tasks",
  communications: "Communications",
  campaigns: "Campaigns",
  support: "Support",
  documents: "Documents",
  reports: "Reports",
  settings: "Settings",
  audit: "Audit",
  integrations: "Integrations",
};

export const areaLabel = (area: string) => AREA_LABELS[area] ?? area;

/** Permission codes grouped by their area prefix ("leads.read" -> "leads"), in catalogue order. */
export const permissionGroups: [string, PermissionCode[]][] = (() => {
  const groups = new Map<string, PermissionCode[]>();
  for (const code of Object.keys(PERMISSIONS) as PermissionCode[]) {
    const area = code.split(".")[0]!;
    groups.set(area, [...(groups.get(area) ?? []), code]);
  }
  return [...groups.entries()];
})();

export const PERMISSION_COUNT = Object.keys(PERMISSIONS).length;

/** Grouped checkbox list of every permission, used by the group and employee type editors. */
export function PermissionChecklist({
  value,
  onChange,
  error,
}: {
  value: PermissionCode[];
  onChange: (codes: PermissionCode[]) => void;
  error?: string;
}) {
  const toggle = (code: PermissionCode) => onChange(value.includes(code) ? value.filter((p) => p !== code) : [...value, code]);
  const toggleArea = (codes: PermissionCode[], on: boolean) =>
    onChange(on ? [...new Set([...value, ...codes])] : value.filter((p) => !codes.includes(p)));

  return (
    <div>
      <p className="text-sm font-medium text-ink">
        Permissions <span className="font-normal text-ink-muted">({value.length} selected)</span>
      </p>
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {permissionGroups.map(([area, codes]) => {
          const all = codes.every((c) => value.includes(c));
          return (
            <fieldset key={area} className="rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-semibold text-ink">{areaLabel(area)}</legend>
              <button type="button" onClick={() => toggleArea(codes, !all)} className="mb-2 text-xs font-medium text-link hover:text-navy">
                {all ? "Clear all" : "Select all"}
              </button>
              <div className="space-y-2">
                {codes.map((code) => (
                  <label key={code} className="flex items-start gap-2 text-sm text-ink">
                    <input type="checkbox" className="mt-0.5 accent-navy" checked={value.includes(code)} onChange={() => toggle(code)} />
                    <span>
                      {PERMISSIONS[code]}
                      <span className="block font-mono text-[11px] text-ink-muted">{code}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
