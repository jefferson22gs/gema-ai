"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { removeTotp, startTotpEnrollment, verifyTotp, type MfaClient } from "@/server/auth/mfa";
import { DomainError, auditAsUser } from "@/server/context";
import { db } from "@/lib/db";
import { rateLimit } from "@/server/http";
import { requireSession } from "@/server/session";

export interface MfaState {
  error?: string;
  message?: string;
  /** Cadastro em andamento: QR (SVG) e segredo só ficam na resposta, nunca no banco. */
  enrollment?: { factorId: string; qrCode: string; secret: string };
}

async function mfaClient() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new DomainError("not_configured", "Autenticação não configurada nesta instalação.");
  return { supabase, mfa: supabase.auth.mfa as unknown as MfaClient };
}

async function audit(action: string) {
  const s = await requireSession().catch(() => null);
  if (s) await db.asUser(s.userId, (q) => auditAsUser(q, { workspaceId: s.workspace.id, action }));
}

export async function startMfaAction(_: MfaState, form: FormData): Promise<MfaState> {
  const s = await requireSession();
  if (!(await rateLimit(`mfa:enroll:${s.userId}`, 10, 3600))) return { error: "Muitas tentativas. Aguarde alguns minutos." };
  try {
    const { mfa } = await mfaClient();
    return { enrollment: await startTotpEnrollment(mfa, String(form.get("label") ?? "")) };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível iniciar agora." };
  }
}

export async function confirmMfaAction(_: MfaState, form: FormData): Promise<MfaState> {
  const s = await requireSession();
  if (!(await rateLimit(`mfa:${s.userId}`, 8, 600))) return { error: "Muitas tentativas. Aguarde alguns minutos." };
  const factorId = z.string().min(1).max(100).safeParse(form.get("factorId"));
  if (!factorId.success) return { error: "Cadastro inválido. Comece de novo." };
  try {
    const { mfa } = await mfaClient();
    await verifyTotp(mfa, factorId.data, String(form.get("code") ?? ""));
    await audit("auth.mfa.enabled");
    refresh();
    return { message: "Verificação em duas etapas ativada. O código será pedido a cada novo login." };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível confirmar agora." };
  }
}

export async function removeMfaAction(_: MfaState, form: FormData): Promise<MfaState> {
  await requireSession();
  const factorId = z.string().min(1).max(100).safeParse(form.get("factorId"));
  if (!factorId.success) return { error: "Autenticador inválido." };
  try {
    const { mfa } = await mfaClient();
    await removeTotp(mfa, factorId.data);
    await audit("auth.mfa.removed");
    refresh();
    return { message: "Autenticador removido." };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível remover agora." };
  }
}

/** Encerra as sessões de outros aparelhos (Supabase `signOut({ scope: "others" })`). Esta continua ativa. */
export async function signOutOthersAction(): Promise<MfaState> {
  await requireSession();
  try {
    const { supabase } = await mfaClient();
    const { error } = await supabase.auth.signOut({ scope: "others" });
    if (error) return { error: "Não foi possível encerrar as outras sessões agora." };
    await audit("auth.sessions.revoked_others");
    return { message: "Sessões em outros aparelhos encerradas. Este aparelho continua conectado." };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível encerrar agora." };
  }
}
