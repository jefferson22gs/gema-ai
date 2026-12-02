import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { db, isDatabaseConfigured } from "@/lib/db";
import { createSupabaseServerClient, isSupabaseAuthConfigured } from "@/lib/supabase/server";
import { DEFAULT_TIMEZONE } from "@/lib/time";
import type { ActorContext } from "./context";
import { mfaGate, type MfaGate } from "./auth/mfa";
import { hasAdminPermission, type AdminPermission, type AdminRole } from "./admin/permissions";
import { getProfile, listMyWorkspaces, type ProfileRow, type WorkspaceSummary } from "./services/workspaces";

export const WORKSPACE_COOKIE = "gema_ws";

export interface Session {
  userId: string;
  email: string | null;
  profile: ProfileRow;
  workspaces: WorkspaceSummary[];
  workspace: WorkspaceSummary;
  isPlatformAdmin: boolean;
  /** Papel administrativo ativo (null = não é administrador ou está suspenso). */
  adminRole: AdminRole | null;
}

export function isPlatformReady(): boolean {
  return isSupabaseAuthConfigured() && isDatabaseConfigured();
}

/** Usuário autenticado validado no servidor Supabase Auth (getUser, não getSession). */
export const getAuthUser = cache(async () => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

/**
 * F1-07: quem ativou o 2º fator só tem sessão depois de digitar o código (aal2). Sem isso, getSession devolve null
 * em TODO lugar (telas, server actions e rotas de API respondem como não autenticado). Erro ao consultar ⇒ exige código.
 */
export const getMfaGate = cache(async (): Promise<MfaGate> => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return "ok";
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return mfaGate(error ? null : data);
});

export const getSession = cache(async (): Promise<Session | null> => {
  // Sessão é sempre dado de request: nunca pode ser pré-renderizada (nem quando falta configuração).
  await connection();
  if (!isPlatformReady()) return null;
  const user = await getAuthUser();
  if (!user) return null;
  if ((await getMfaGate()) === "needs_code") return null;
  const { profile, workspaces } = await db.asUser(user.id, async (q) => ({
    profile: await getProfile(q, user.id),
    workspaces: await listMyWorkspaces(q, user.id),
  }));
  if (!profile || !workspaces.length) return null;
  const selected = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const workspace = workspaces.find((w) => w.id === selected) ?? workspaces[0];
  const [admin] = await db.asService((q) =>
    q.query<{ role: string }>("select role from platform_admins where user_id = $1 and status = 'active'", [user.id]),
  );
  return {
    userId: user.id, email: user.email ?? null, profile, workspaces, workspace,
    isPlatformAdmin: Boolean(admin), adminRole: (admin?.role as AdminRole | undefined) ?? null,
  };
});

export async function requireSession(): Promise<Session> {
  if (isSupabaseAuthConfigured() && !isDatabaseConfigured()) {
    // Auth configurada, mas sem DATABASE_URL: erro explícito (tratado por app/app/error.tsx), sem loop de login.
    throw new Error("DATABASE_URL não configurado.");
  }
  const s = await getSession();
  if (!s) redirect((await getAuthUser()) && (await getMfaGate()) === "needs_code" ? "/entrar/codigo" : "/entrar");
  return s;
}

export async function requirePlatformAdmin(): Promise<Session> {
  const s = await requireSession();
  if (!s.isPlatformAdmin) redirect("/app");
  if (await adminMfaRequired()) {
    const supabase = await createSupabaseServerClient();
    const { data } = (await supabase?.auth.mfa.getAuthenticatorAssuranceLevel()) ?? { data: null };
    if (data?.currentLevel !== "aal2") redirect("/app/configuracoes?mfa=admin");
  }
  return s;
}

const ADMIN_MFA_FLAG = "admin.require_mfa";
/** Política opcional (flag `admin.require_mfa`): administradores só entram com 2º fator ativo. Nasce desligada. */
async function adminMfaRequired(): Promise<boolean> {
  const [row] = await db.asService((q) => q.query<{ enabled: boolean }>("select enabled from feature_flags where key = $1", [ADMIN_MFA_FLAG]));
  return row?.enabled === true;
}

/**
 * Exige uma permissão administrativa específica. Usado em TODA página e server action do Super Admin:
 * esconder item do menu não é controle de acesso.
 */
export async function requireAdminPermission(permission: AdminPermission): Promise<Session & { adminRole: AdminRole }> {
  const s = await requirePlatformAdmin();
  if (!s.adminRole || !hasAdminPermission(s.adminRole, "active", permission)) redirect("/super-admin?sem-permissao=1");
  return s as Session & { adminRole: AdminRole };
}

export function actorContext(s: Session, channel: ActorContext["channel"] = "dashboard"): ActorContext {
  return {
    userId: s.userId,
    workspaceId: s.workspace.id,
    timezone: s.profile.timezone || DEFAULT_TIMEZONE,
    now: new Date(),
    channel,
  };
}
