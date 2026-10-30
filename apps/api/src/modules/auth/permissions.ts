import type { Prisma } from "@prisma/client";

/**
 * Where a user's permissions come from:
 *   role defaults (EmployeeType model) + every group (Role model) + individual GRANTs − individual DENYs.
 * UI wording: "Role" = EmployeeType, "Group" = Role.
 * DENY always wins. Expired overrides and inactive roles are ignored.
 * This is the only place effective permissions are computed; session resolution and the
 * users module both use it so what the UI shows matches what the API enforces.
 */
export function permissionSourcesInclude(now = new Date()) {
  return {
    roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
    employeeType: { include: { permissions: { include: { permission: true } } } },
    permissionOverrides: {
      where: { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      include: { permission: true },
    },
  } satisfies Prisma.UserInclude;
}

export type UserWithPermissionSources = Prisma.UserGetPayload<{ include: ReturnType<typeof permissionSourcesInclude> }>;

export type PermissionSource =
  | { kind: "EMPLOYEE_TYPE"; id: string; name: string }
  | { kind: "GROUP"; id: string; name: string }
  | { kind: "GRANT"; id: string; reason: string; expiresAt: Date | null }
  | { kind: "DENY"; id: string; reason: string; expiresAt: Date | null };

export interface EffectivePermission {
  code: string;
  granted: boolean;
  sources: PermissionSource[];
}

export function computeEffectivePermissions(user: UserWithPermissionSources, now = new Date()): Map<string, EffectivePermission> {
  const result = new Map<string, EffectivePermission>();
  const entry = (code: string) => {
    let e = result.get(code);
    if (!e) result.set(code, (e = { code, granted: false, sources: [] }));
    return e;
  };

  if (user.employeeType?.isActive) {
    for (const p of user.employeeType.permissions) {
      entry(p.permission.code).sources.push({ kind: "EMPLOYEE_TYPE", id: user.employeeType.id, name: user.employeeType.name });
    }
  }
  for (const r of user.roles) {
    for (const p of r.role.permissions) entry(p.permission.code).sources.push({ kind: "GROUP", id: r.role.id, name: r.role.name });
  }
  const active = user.permissionOverrides.filter((o) => !o.expiresAt || o.expiresAt > now);
  for (const o of active) {
    entry(o.permission.code).sources.push({ kind: o.effect, id: o.id, reason: o.reason, expiresAt: o.expiresAt });
  }

  for (const e of result.values()) {
    const denied = e.sources.some((s) => s.kind === "DENY");
    e.granted = !denied && e.sources.length > 0;
  }
  return result;
}

export const grantedCodes = (effective: Map<string, EffectivePermission>) =>
  [...effective.values()].filter((e) => e.granted).map((e) => e.code).sort();
