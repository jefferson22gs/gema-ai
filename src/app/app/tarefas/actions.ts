"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, type ServiceDeps } from "@/server/context";
import * as tasks from "@/server/services/tasks";
import { actorContext, requireSession } from "@/server/session";
import type { ActionState } from "../actions";

async function withTasks<T>(fn: (d: ServiceDeps) => Promise<T>): Promise<T> {
  const s = await requireSession();
  const ctx = actorContext(s);
  return db.asUser(s.userId, (q) => fn({ q, ctx }));
}

async function act(fn: () => Promise<string | undefined>): Promise<ActionState> {
  try {
    const message = await fn();
    refresh();
    return { ok: true, message };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível salvar. Tente novamente." };
  }
}

const id = (form: FormData, key = "id") => z.string().uuid().parse(form.get(key));

export async function setStageAction(_: ActionState, form: FormData): Promise<ActionState> {
  const stage = z.enum(tasks.TASK_STAGES).safeParse(form.get("stage"));
  if (!stage.success) return { error: "Etapa inválida." };
  return act(async () => { await withTasks((d) => tasks.setTaskStage(d, id(form), stage.data)); return undefined; });
}

export async function toggleDoneAction(_: ActionState, form: FormData): Promise<ActionState> {
  const done = form.get("done") === "true";
  return act(async () => {
    await withTasks(async (d) => { if (done) await tasks.reopenTask(d, id(form)); else await tasks.completeTask(d, id(form)); });
    return undefined;
  });
}

export async function addChecklistItemAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => { await withTasks((d) => tasks.addChecklistItem(d, id(form), String(form.get("text") ?? ""))); return "Item adicionado."; });
}

export async function toggleChecklistItemAction(_: ActionState, form: FormData): Promise<ActionState> {
  const index = z.coerce.number().int().min(0).safeParse(form.get("index"));
  if (!index.success) return { error: "Item inválido." };
  return act(async () => { await withTasks((d) => tasks.toggleChecklistItem(d, id(form), index.data, form.get("done") === "true")); return undefined; });
}

export async function setDependencyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const raw = String(form.get("dependsOn") ?? "");
  const dep = raw ? z.string().uuid().safeParse(raw) : null;
  if (dep && !dep.success) return { error: "Dependência inválida." };
  return act(async () => {
    await withTasks((d) => tasks.setTaskDependency(d, id(form), dep ? dep.data : null));
    return dep ? "Dependência definida." : "Dependência removida.";
  });
}

export async function addCommentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => { await withTasks((d) => tasks.addTaskComment(d, id(form), String(form.get("body") ?? ""))); return "Comentário publicado."; });
}

/** Comentários são carregados sob demanda ao abrir os detalhes (evita N consultas ao renderizar a lista). */
export async function loadCommentsAction(taskId: string): Promise<{ id: string; body: string; createdAt: string; author: string }[]> {
  const parsed = z.string().uuid().safeParse(taskId);
  if (!parsed.success) return [];
  const rows = await withTasks((d) => tasks.listTaskComments(d, parsed.data));
  return rows.map((r) => ({ id: r.id, body: r.body, createdAt: new Date(r.created_at).toISOString(), author: r.author_name ?? "Membro" }));
}
