"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { DomainError } from "@/server/context";
import { rateLimit } from "@/server/http";
import type { MeetingMinutes } from "@/server/meetings/minutes";
import { createTasksFromMinutes, previewMinutes } from "@/server/services/meetings";
import { actorContext, requireSession } from "@/server/session";

export interface MinutesState {
  error?: string;
  done?: string;
  text?: string;
  title?: string;
  preview?: MeetingMinutes;
}

/** Prévia: só lê o texto e aponta decisões/ações explícitas. Nada é gravado. */
export async function previewMinutesAction(_: MinutesState, form: FormData): Promise<MinutesState> {
  const s = await requireSession();
  const text = String(form.get("text") ?? "");
  const title = String(form.get("title") ?? "").slice(0, 120);
  try {
    const preview = previewMinutes(actorContext(s), text);
    return { text, title, preview };
  } catch (e) {
    return { text, title, error: e instanceof DomainError ? e.message : "Não foi possível ler a ata." };
  }
}

/** Cria as tarefas escolhidas na prévia (privadas, idempotentes pela ata + linha). */
export async function createMinutesTasksAction(_: MinutesState, form: FormData): Promise<MinutesState> {
  const s = await requireSession();
  if (!(await rateLimit(`minutes:${s.userId}`, 30, 3600))) return { error: "Muitas tentativas. Aguarde alguns minutos." };
  const text = String(form.get("text") ?? "");
  const title = String(form.get("title") ?? "");
  const lines = form.getAll("line").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  try {
    const r = await db.asUser(s.userId, (q) => createTasksFromMinutes({ q, ctx: actorContext(s) }, { text, meetingTitle: title, lines }));
    refresh();
    return { done: `${r.created} tarefa(s) criada(s)${r.existing ? `; ${r.existing} já existia(m) desta ata` : ""}.` };
  } catch (e) {
    return { text, title, error: e instanceof DomainError ? e.message : "Não foi possível criar as tarefas." };
  }
}
