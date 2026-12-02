"use server";
import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireSession, actorContext } from "@/server/session";
import { requestPaymentOperation } from "@/server/services/payments";
import { DomainError } from "@/server/context";
import { integrationOn } from "@/server/admin/switches";
import type { ActionState } from "../actions";
export async function requestPaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const s = await requireSession();
    if (!(await integrationOn("asaas"))) return { error: "Cobranças pelo Asaas estão desligadas pela administração. Nenhum pagamento foi processado." };
    await db.asUser(s.userId, q => requestPaymentOperation({ q, ctx: actorContext(s) }, {
      kind: form.get("kind"), titleId: form.get("titleId") || null, planId: form.get("planId") || null,
      method: form.get("method") || "BOLETO", name: String(form.get("name") ?? ""), taxId: String(form.get("taxId") ?? ""),
      confirmed: form.get("confirmed") === "on",
    }));
    refresh();
    return { ok: true, message: "Solicitação registrada. Acompanhe o processamento abaixo. Nenhum pagamento foi confirmado." };
  } catch (e) { return { error: e instanceof DomainError ? e.message : "Não foi possível solicitar. Confira as operações antes de repetir." }; }
}
