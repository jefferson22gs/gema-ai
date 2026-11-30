"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, type ServiceDeps } from "@/server/context";
import { convertInsightToTask, dismissInsight, generateInsights } from "@/server/services/insights";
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
    if (e instanceof DomainError) return { error: e.message };
    console.error("[insights]", e instanceof Error ? e.message : e);
    return { error: "Não foi possível concluir agora. Tente novamente." };
  }
}

const idSchema = z.string().uuid();

export async function refreshInsightsAction(): Promise<ActionState> {
  return act(async () => {
    const r = await withDeps((d) => generateInsights(d));
    return r.created ? `${r.created} novo(s) insight(s).` : "Nada novo: os insights já estão atualizados.";
  });
}

export async function dismissInsightAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return { error: "Insight inválido." };
  return act(async () => { await withDeps((d) => dismissInsight(d, id.data)); return "Insight dispensado."; });
}

export async function convertInsightAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return { error: "Insight inválido." };
  return act(async () => { await withDeps((d) => convertInsightToTask(d, id.data)); return "Tarefa criada."; });
}
