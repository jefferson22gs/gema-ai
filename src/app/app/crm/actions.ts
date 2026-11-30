"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { toCents } from "@/lib/money";
import { DomainError, type ServiceDeps } from "@/server/context";
import { parseQuantityMilli, type ProposalItemInput, type ProposalStatus } from "@/server/finance/proposal";
import * as crm from "@/server/services/crm";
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

const uuid = z.string().uuid();
const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

/** Valor opcional em R$ (vazio = 0). */
function optionalCents(raw: string): number | null {
  if (!raw || raw === "0" || raw === "0,00") return 0;
  return toCents(raw);
}

export async function createAccountAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id = "";
  const r = await act(async () => {
    id = await withDeps((d) => crm.createAccount(d, {
      kind: str(form, "kind") === "customer" ? "customer" : "lead",
      name: str(form, "name"), company: str(form, "company"), email: str(form, "email"), phone: str(form, "phone"),
      taxId: str(form, "taxId"), source: str(form, "source"), notes: str(form, "notes"),
      responsibleId: uuid.safeParse(form.get("responsibleId")).data ?? null,
    }));
    return "Cliente cadastrado.";
  });
  if (r.ok && id && form.get("open") === "1") redirect(`/app/crm/clientes/${id}`);
  return r;
}

export async function updateAccountAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Cliente inválido." };
  return act(async () => {
    await withDeps((d) => crm.updateAccount(d, id.data, {
      kind: str(form, "kind") === "customer" ? "customer" : "lead",
      name: str(form, "name"), company: str(form, "company"), email: str(form, "email"), phone: str(form, "phone"),
      taxId: str(form, "taxId"), source: str(form, "source"), notes: str(form, "notes"),
      responsibleId: uuid.safeParse(form.get("responsibleId")).data ?? null,
    }));
    return "Cliente atualizado.";
  });
}

export async function archiveAccountAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Cliente inválido." };
  const r = await act(async () => {
    await withDeps((d) => crm.archiveAccount(d, id.data));
    return "Cliente arquivado.";
  });
  if (r.ok) redirect("/app/crm/clientes");
  return r;
}

export async function createOpportunityAction(_: ActionState, form: FormData): Promise<ActionState> {
  const accountId = uuid.safeParse(form.get("accountId"));
  if (!accountId.success) return { error: "Escolha o cliente." };
  const amount = optionalCents(str(form, "amount"));
  if (amount === null) return { error: "Valor inválido." };
  return act(async () => {
    await withDeps((d) => crm.createOpportunity(d, {
      accountId: accountId.data, title: str(form, "title"), amountCents: amount,
      stageId: uuid.safeParse(form.get("stageId")).data, expectedCloseOn: str(form, "expectedCloseOn") || null,
      assigneeId: uuid.safeParse(form.get("assigneeId")).data ?? null, notes: str(form, "notes"),
    }));
    return "Oportunidade criada.";
  });
}

export async function moveOpportunityAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  const stageId = uuid.safeParse(form.get("stageId"));
  if (!id.success || !stageId.success) return { error: "Escolha o estágio." };
  return act(async () => {
    const r = await withDeps((d) => crm.moveOpportunity(d, id.data, stageId.data, str(form, "lostReason")));
    return r.outcome === "won" ? "Negócio ganho! O lead virou cliente." : r.outcome === "lost" ? "Oportunidade marcada como perdida." : "Estágio atualizado.";
  });
}

export async function deleteOpportunityAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Oportunidade inválida." };
  return act(async () => {
    await withDeps((d) => crm.deleteOpportunity(d, id.data));
    return "Oportunidade removida.";
  });
}

export async function createStageAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => crm.createStage(d, { name: str(form, "name") }));
    return "Estágio criado.";
  });
}

export async function updateStageAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  const position = Number(str(form, "position"));
  if (!id.success) return { error: "Estágio inválido." };
  return act(async () => {
    await withDeps((d) => crm.updateStage(d, id.data, { name: str(form, "name"), position: Number.isInteger(position) ? position : undefined }));
    return "Estágio atualizado.";
  });
}

export async function archiveStageAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Estágio inválido." };
  return act(async () => {
    await withDeps((d) => crm.archiveStage(d, id.data));
    return "Estágio arquivado.";
  });
}

export async function createProposalAction(_: ActionState, form: FormData): Promise<ActionState> {
  const accountId = uuid.safeParse(form.get("accountId"));
  if (!accountId.success) return { error: "Cliente inválido." };
  let id = "";
  const r = await act(async () => {
    id = await withDeps((d) => crm.createProposal(d, {
      accountId: accountId.data, opportunityId: uuid.safeParse(form.get("opportunityId")).data ?? null,
      title: str(form, "title"), validUntil: str(form, "validUntil") || undefined,
    }));
    return "Proposta criada.";
  });
  if (r.ok && id) redirect(`/app/crm/propostas/${id}`);
  return r;
}

export async function saveProposalAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Proposta inválida." };
  const descriptions = form.getAll("itemDescription").map(String);
  const quantities = form.getAll("itemQuantity").map(String);
  const prices = form.getAll("itemPrice").map(String);
  const items: ProposalItemInput[] = [];
  for (let i = 0; i < descriptions.length; i++) {
    const description = descriptions[i].trim();
    if (!description && !quantities[i]?.trim() && !prices[i]?.trim()) continue; // linha vazia
    const quantityMilli = parseQuantityMilli(quantities[i] ?? "");
    const unitPriceCents = optionalCents((prices[i] ?? "").trim());
    if (quantityMilli === null) return { error: `Quantidade inválida no item ${i + 1}.` };
    if (unitPriceCents === null) return { error: `Preço inválido no item ${i + 1}.` };
    items.push({ description, quantityMilli, unitPriceCents });
  }
  const discount = optionalCents(str(form, "discount"));
  if (discount === null) return { error: "Desconto inválido." };
  return act(async () => {
    await withDeps(async (d) => {
      await crm.updateProposal(d, id.data, { title: str(form, "title"), validUntil: str(form, "validUntil"), notes: str(form, "notes") });
      await crm.setProposalItems(d, id.data, items, discount);
    });
    return "Proposta salva.";
  });
}

export async function setProposalStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  const to = z.enum(["draft", "sent", "accepted", "rejected", "expired"]).safeParse(form.get("status"));
  if (!id.success || !to.success) return { error: "Status inválido." };
  const LABEL: Record<ProposalStatus, string> = { draft: "Proposta voltou para rascunho.", sent: "Proposta marcada como enviada.", accepted: "Proposta aceita.", rejected: "Proposta recusada.", expired: "Proposta expirada." };
  return act(async () => {
    await withDeps((d) => crm.setProposalStatus(d, id.data, to.data));
    return LABEL[to.data];
  });
}

export async function deleteProposalAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  const accountId = uuid.safeParse(form.get("accountId"));
  if (!id.success) return { error: "Proposta inválida." };
  const r = await act(async () => {
    await withDeps((d) => crm.deleteProposal(d, id.data));
    return "Proposta excluída.";
  });
  if (r.ok) redirect(accountId.success ? `/app/crm/clientes/${accountId.data}` : "/app/crm");
  return r;
}
