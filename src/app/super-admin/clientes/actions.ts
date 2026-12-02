"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { applyClientAction, CLIENT_ACTIONS } from "@/server/admin/clients";
import { DomainError } from "@/server/context";
import { requireAdminPermission } from "@/server/session";

export interface ClientActionState { ok?: string; error?: string }

/** Ação administrativa sobre a conta: permissão no servidor, confirmação digitada e justificativa obrigatórias. */
export async function clientAction(_: ClientActionState, form: FormData): Promise<ClientActionState> {
  try {
    const s = await requireAdminPermission("clients.manage");
    const input = z.object({
      action: z.enum(CLIENT_ACTIONS),
      userId: z.string().uuid(),
      reason: z.string().min(10, "Justificativa com no mínimo 10 caracteres.").max(300),
      days: z.coerce.number().int().min(0).max(365).optional(),
      confirm: z.string().refine((v) => v.trim().toUpperCase() === "CONFIRMAR", "Digite CONFIRMAR para prosseguir."),
    }).parse(Object.fromEntries(form));
    if (input.userId === s.userId && (input.action === "suspend" || input.action === "revoke_sessions")) {
      throw new DomainError("invalid", "Você não pode aplicar esta ação na sua própria conta.");
    }
    const ok = await applyClientAction(db, s.userId, input);
    if (input.action === "revoke_sessions") {
      // Apaga sessões e refresh tokens do Supabase Auth: o próximo uso do token expira (até 1 h no máximo).
      const done = await db.asService(async (q) => {
        const t = await q.query<{ ok: boolean }>("select to_regclass('auth.sessions') is not null as ok");
        if (!t[0]?.ok) return false;
        await q.query("delete from auth.sessions where user_id = $1", [input.userId]);
        return true;
      });
      if (!done) return { error: "Revogação registrada, mas o banco de autenticação não está acessível neste ambiente." };
    }
    refresh();
    return { ok };
  } catch (e) {
    if (e instanceof z.ZodError) return { error: e.issues[0]?.message ?? "Dados inválidos." };
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}
