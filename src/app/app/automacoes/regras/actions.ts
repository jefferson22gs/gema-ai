"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DefinitionError, definitionFromForm } from "@/server/automations/dsl";
import { createFlow, deleteFlow, runFlowNow, setFlowEnabled, simulateFlow, updateFlow, type PlanItem } from "@/server/automations/rules-v2";
import { DomainError, type ServiceDeps } from "@/server/context";
import { actorContext, requireSession } from "@/server/session";
import type { ActionState } from "../../actions";

export interface SimulationState extends ActionState {
  items?: (Omit<PlanItem, "actions" | "calculation"> & { actions: { label: string; title: string; detail: string }[]; formula?: string })[];
}

async function withDeps<T>(fn: (d: ServiceDeps) => Promise<T>): Promise<T> {
  const s = await requireSession();
  return db.asUser(s.userId, (q) => fn({ q, ctx: actorContext(s) }));
}

function failure(e: unknown): ActionState {
  if (e instanceof DomainError || e instanceof DefinitionError) return { error: e.message };
  console.error("[regras]", e instanceof Error ? e.message : e);
  return { error: "Não foi possível concluir agora. Tente novamente." };
}

const getter = (form: FormData) => (key: string) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
};

const optionalId = (form: FormData) => {
  const v = form.get("id");
  if (typeof v !== "string" || !v) return undefined;
  const r = z.string().uuid().safeParse(v);
  if (!r.success) throw new DomainError("invalid", "Regra inválida.");
  return r.data;
};

export async function saveRuleAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const id = optionalId(form);
    const definition = definitionFromForm(getter(form));
    const message = await withDeps(async (d) => {
      if (id) return `Regra atualizada (versão ${(await updateFlow(d, id, definition)).version}).`;
      await createFlow(d, definition);
      return "Regra criada (versão 1).";
    });
    refresh();
    return { ok: true, message };
  } catch (e) {
    return failure(e);
  }
}

function describeAction(a: PlanItem["actions"][number], tz: string): string {
  if (a.type === "notify") return `${a.body ?? ""} · canais: ${(a.channels ?? []).join(", ")}`;
  if (a.type === "create_task") return `prioridade ${a.priority ?? "medium"}${a.dueAt ? ` · prazo ${a.dueAt.toLocaleString("pt-BR", { timeZone: tz })}` : ""}`;
  return a.remindAt ? `em ${a.remindAt.toLocaleString("pt-BR", { timeZone: tz })}` : "";
}

/** Dry-run: avalia a regra (salva ou do formulário) e devolve o que faria. Não grava nada. */
export async function simulateRuleAction(_: SimulationState, form: FormData): Promise<SimulationState> {
  try {
    const id = optionalId(form);
    const fromForm = form.get("from_form") === "1";
    const s = await requireSession();
    const ctx = actorContext(s);
    const definition = fromForm ? definitionFromForm(getter(form)) : undefined;
    const r = await db.asUser(s.userId, (q) => simulateFlow({ q, ctx }, { flowId: fromForm ? undefined : id, definition }));
    const items = r.items.map((i) => ({
      eventKey: i.eventKey, fields: i.fields, status: i.status, depth: i.depth, reason: i.reason, formula: i.calculation?.formula,
      actions: i.actions.map((a) => ({ label: a.label, title: a.title, detail: describeAction(a, ctx.timezone) })),
    }));
    const would = items.filter((i) => i.status === "would_run").length;
    return { ok: true, items, message: items.length ? `Simulação: ${would} de ${items.length} evento(s) executariam. Nada foi gravado.` : "Simulação: nenhum evento no momento. Nada foi gravado." };
  } catch (e) {
    return failure(e);
  }
}

const idSchema = z.string().uuid();

export async function toggleRuleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return { error: "Regra inválida." };
  try {
    const enable = form.get("enable") === "true";
    await withDeps((d) => setFlowEnabled(d, id.data, enable));
    refresh();
    return { ok: true, message: enable ? "Regra ativada." : "Regra pausada." };
  } catch (e) {
    return failure(e);
  }
}

export async function runRuleNowAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return { error: "Regra inválida." };
  try {
    const s = await requireSession();
    const r = await runFlowNow(db, s.userId, s.workspace.id, id.data, new Date());
    refresh();
    return { ok: true, message: `Executada: ${r.ran} ação(ões) disparada(s), ${r.skipped} ignorada(s), ${r.rateLimited} bloqueada(s) pelo limite.` };
  } catch (e) {
    return failure(e);
  }
}

export async function deleteRuleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return { error: "Regra inválida." };
  try {
    await withDeps((d) => deleteFlow(d, id.data));
    refresh();
    return { ok: true, message: "Regra removida." };
  } catch (e) {
    return failure(e);
  }
}
