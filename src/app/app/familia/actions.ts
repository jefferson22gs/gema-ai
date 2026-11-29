"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { toCents } from "@/lib/money";
import { DomainError, type ServiceDeps } from "@/server/context";
import type { SplitRule } from "@/server/finance/split";
import * as shared from "@/server/services/shared-expenses";
import { actorContext, requireSession } from "@/server/session";
import type { ActionState } from "../actions";

async function withDeps<T>(fn: (d: ServiceDeps) => Promise<T>): Promise<T> {
  const s = await requireSession();
  return db.asUser(s.userId, (q) => fn({ q, ctx: actorContext(s) }));
}

async function act(fn: () => Promise<string>): Promise<ActionState> {
  try {
    const message = await fn();
    refresh();
    return { ok: true, message };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível salvar. Tente novamente." };
  }
}

export async function registerExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  const amount = toCents(String(form.get("amount") ?? ""));
  if (amount === null) return { error: "Valor inválido." };
  const members = form.getAll("members").map(String).filter((m) => z.string().uuid().safeParse(m).success);
  const mode = z.enum(["equal", "exact", "percent"]).catch("equal").parse(form.get("mode"));
  let rule: SplitRule;
  if (mode === "equal") rule = { mode, members };
  else {
    const values: Record<string, number> = {};
    for (const m of members) {
      const raw = String(form.get(`v_${m}`) ?? "").trim();
      if (mode === "exact") {
        const c = raw === "" || raw === "0" ? 0 : toCents(raw);
        if (c === null) return { error: "Valor de participante inválido." };
        values[m] = c;
      } else {
        // Percentual com até duas casas → pontos-base (33,33% = 3333).
        const p = Number(raw.replace(",", "."));
        if (!Number.isFinite(p) || p < 0 || p > 100) return { error: "Percentual inválido." };
        values[m] = Math.round(p * 100);
      }
    }
    rule = mode === "exact" ? { mode, shares: values } : { mode, basisPoints: values };
  }
  return act(async () => {
    const r = await withDeps((d) => shared.registerSharedExpense(d, {
      description: String(form.get("description") ?? ""),
      amountCents: amount,
      spentOn: String(form.get("spentOn") ?? "") || undefined,
      rule,
      idempotencyKey: String(form.get("idempotencyKey") ?? "") || undefined,
    }));
    return r.created ? "Despesa registrada e dividida." : "Esta despesa já tinha sido registrada.";
  });
}

export async function recordSettlementAction(_: ActionState, form: FormData): Promise<ActionState> {
  const to = z.string().uuid().safeParse(form.get("to"));
  const amount = toCents(String(form.get("amount") ?? ""));
  if (!to.success || amount === null) return { error: "Informe a pessoa e o valor." };
  return act(async () => {
    await withDeps((d) => shared.recordSettlement(d, to.data, amount, String(form.get("note") ?? "")));
    return "Acerto registrado. Aguardando confirmação de quem recebeu.";
  });
}

export async function confirmSettlementAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => shared.confirmSettlement(d, z.string().uuid().parse(form.get("id")))))) throw new DomainError("not_found", "Acerto não encontrado ou já confirmado.");
    return "Acerto confirmado.";
  });
}

export async function deleteExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => shared.deleteSharedExpense(d, z.string().uuid().parse(form.get("id")))))) throw new DomainError("forbidden", "Só quem registrou ou pagou pode excluir.");
    return "Despesa excluída.";
  });
}
