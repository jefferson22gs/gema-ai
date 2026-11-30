"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { toCents } from "@/lib/money";
import { DomainError, type ServiceDeps } from "@/server/context";
import type { DreGroup } from "@/server/finance/dre";
import * as biz from "@/server/services/business-finance";
import { actorContext, requireSession } from "@/server/session";
import type { ActionState } from "../../actions";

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

const uuid = z.string().uuid();
const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

export async function createTitleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const kind = z.enum(["payable", "receivable"]).safeParse(form.get("kind"));
  if (!kind.success) return { error: "Tipo inválido." };
  const amount = toCents(str(form, "amount"));
  if (amount === null) return { error: "Valor inválido." };
  const due = str(form, "dueDate");
  return act(async () => {
    const r = await withDeps((d) => biz.createTitle(d, {
      kind: kind.data, description: str(form, "description"), counterpartyName: str(form, "counterpartyName"),
      crmAccountId: uuid.safeParse(form.get("crmAccountId")).data ?? null,
      amountCents: amount, competenceDate: str(form, "competenceDate") || due, dueDate: due,
      categoryId: uuid.safeParse(form.get("categoryId")).data ?? null, costCenterId: uuid.safeParse(form.get("costCenterId")).data ?? null,
      documentRef: str(form, "documentRef"), idempotencyKey: str(form, "idempotencyKey") || undefined,
    }));
    if (!r.created) return "Este título já tinha sido lançado.";
    return kind.data === "payable" ? "Conta a pagar lançada." : "Conta a receber lançada.";
  });
}

export async function registerPaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Título inválido." };
  const raw = str(form, "amount");
  const amount = raw ? toCents(raw) : undefined;
  if (amount === null) return { error: "Valor inválido." };
  const method = z.enum(["pix", "boleto", "transfer", "card", "cash", "other"]).safeParse(form.get("method"));
  return act(async () => {
    const r = await withDeps((d) => biz.registerPayment(d, id.data, {
      amountCents: amount, paidOn: str(form, "paidOn") || undefined, method: method.success ? method.data : null,
      note: str(form, "note"), idempotencyKey: str(form, "idempotencyKey") || undefined,
    }));
    return r.status === "paid" ? "Baixa registrada: título quitado." : `Baixa parcial registrada. Saldo em aberto: ${(r.openCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`;
  });
}

export async function reversePaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Baixa inválida." };
  return act(async () => {
    await withDeps((d) => biz.reversePayment(d, id.data));
    return "Baixa estornada.";
  });
}

export async function cancelTitleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Título inválido." };
  return act(async () => {
    await withDeps((d) => biz.cancelTitle(d, id.data, str(form, "reason")));
    return "Título cancelado.";
  });
}

export async function createCostCenterAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => biz.createCostCenter(d, { name: str(form, "name"), code: str(form, "code") }));
    return "Centro de custo criado.";
  });
}

export async function archiveCostCenterAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Centro de custo inválido." };
  return act(async () => {
    await withDeps((d) => biz.archiveCostCenter(d, id.data));
    return "Centro de custo arquivado.";
  });
}

export async function createCategoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const group = z.enum(["gross_revenue", "financial_income", "deduction", "cost", "operating_expense", "financial_expense"]).safeParse(form.get("group"));
  if (!group.success) return { error: "Grupo da DRE inválido." };
  return act(async () => {
    await withDeps((d) => biz.createBizCategory(d, { name: str(form, "name"), group: group.data as DreGroup }));
    return "Categoria criada.";
  });
}
