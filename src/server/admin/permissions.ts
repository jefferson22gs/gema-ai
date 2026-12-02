import type { Database } from "@/lib/db/types";
import { DomainError } from "@/server/context";

export const ADMIN_PERMISSIONS = ["overview.read", "clients.read", "clients.manage", "billing.read", "billing.manage", "support.read", "support.manage", "content.read", "content.manage", "integrations.read", "integrations.manage", "ai.read", "ai.manage", "operations.read", "operations.manage", "audit.read", "team.manage", "settings.manage", "training.read"] as const;
export type AdminPermission = typeof ADMIN_PERMISSIONS[number];
export type AdminRole = "super_admin" | "admin" | "finance" | "support" | "marketing" | "technical" | "auditor";
const READ = ADMIN_PERMISSIONS.filter((p) => p.endsWith(".read"));
const ROLES: Record<AdminRole, readonly AdminPermission[]> = {
  super_admin: ADMIN_PERMISSIONS,
  admin: [...READ, "clients.manage", "support.manage", "operations.manage"],
  finance: ["overview.read", "clients.read", "billing.read", "billing.manage", "training.read"],
  support: ["overview.read", "clients.read", "support.read", "support.manage", "integrations.read", "training.read"],
  marketing: ["overview.read", "content.read", "content.manage", "training.read"],
  technical: ["overview.read", "integrations.read", "integrations.manage", "ai.read", "ai.manage", "operations.read", "operations.manage", "training.read"],
  auditor: READ,
};
export function hasAdminPermission(role: string, status: string, permission: AdminPermission): boolean {
  return status === "active" && Object.hasOwn(ROLES, role) && ROLES[role as AdminRole].includes(permission);
}

/** Cada operação valida o papel atual; nunca confia em claims editáveis nem na visibilidade do menu. */
export async function assertAdminPermission(db: Database, userId: string, permission: AdminPermission): Promise<AdminRole> {
  const [admin] = await db.asService((q) => q.query<{ role: string; status: string }>(
    "select role, status from platform_admins where user_id = $1", [userId],
  ));
  if (!admin || !hasAdminPermission(admin.role, admin.status, permission)) {
    throw new DomainError("forbidden", "Seu perfil administrativo não permite esta operação.");
  }
  return admin.role as AdminRole;
}
