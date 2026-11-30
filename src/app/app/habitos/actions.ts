"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, type ServiceDeps } from "@/server/context";
import * as habits from "@/server/services/habits";
import { actorContext, requireSession } from "@/server/session";
import type { ActionState } from "../actions";

async function withDeps<T>(fn: (d: ServiceDeps) => Promise<T>): Promise<T> {
  const s = await requireSession();
  return db.asUser(s.userId, (q) => fn({ q, ctx: actorContext(s) }));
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

export async function createHabitAction(_: ActionState, form: FormData): Promise<ActionState> {
  const frequency = form.get("frequency") === "weekly" ? "weekly" : "daily";
  const target = Number(form.get("target") ?? 1);
  return act(async () => {
    await withDeps((d) => habits.createHabit(d, {
      name: String(form.get("name") ?? ""), frequency, targetPerPeriod: frequency === "weekly" ? target : 1,
      visibility: form.get("shared") === "on" ? "workspace" : "private",
    }));
    return "Hábito criado.";
  });
}

export async function toggleHabitAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = z.string().uuid().safeParse(form.get("id"));
  if (!id.success) return { error: "Hábito inválido." };
  const date = String(form.get("date") ?? "") || undefined;
  return act(async () => { await withDeps((d) => habits.setHabitDone(d, id.data, form.get("done") === "true", date)); return undefined; });
}

export async function archiveHabitAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = z.string().uuid().safeParse(form.get("id"));
  if (!id.success) return { error: "Hábito inválido." };
  return act(async () => {
    if (!(await withDeps((d) => habits.archiveHabit(d, id.data)))) throw new DomainError("forbidden", "Só quem criou o hábito pode arquivá-lo.");
    return "Hábito arquivado.";
  });
}
