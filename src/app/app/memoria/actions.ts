"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, type ServiceDeps } from "@/server/context";
import * as mem from "@/server/services/memories";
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
    return { error: e instanceof DomainError ? e.message : "Não foi possível salvar." };
  }
}

const category = z.enum(mem.MEMORY_CATEGORIES);

export async function addMemoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const c = category.safeParse(form.get("category"));
  if (!c.success) return { error: "Escolha uma categoria." };
  return act(async () => {
    const r = await withDeps((d) => mem.addMemory(d, { category: c.data, content: String(form.get("content") ?? "") }));
    return r.created ? "Memória salva." : "Você já tinha essa memória; atualizei a data.";
  });
}

export async function editMemoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = z.string().uuid().safeParse(form.get("id"));
  const c = category.safeParse(form.get("category"));
  if (!id.success || !c.success) return { error: "Dados inválidos." };
  return act(async () => {
    await withDeps((d) => mem.updateMemory(d, id.data, { content: String(form.get("content") ?? ""), category: c.data }));
    return "Memória atualizada.";
  });
}

export async function pinMemoryAction(form: FormData) {
  const id = z.string().uuid().parse(form.get("id"));
  await withDeps((d) => mem.updateMemory(d, id, { pinned: form.get("pinned") === "true" }));
  refresh();
}

export async function deleteMemoryAction(form: FormData) {
  await withDeps((d) => mem.deleteMemory(d, z.string().uuid().parse(form.get("id"))));
  refresh();
}

export async function clearMemoriesAction(_: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("confirm") !== "ESQUECER") return { error: "Digite ESQUECER para confirmar." };
  return act(async () => {
    const n = await withDeps((d) => mem.clearMemories(d));
    return `${n} memória(s) apagada(s) deste workspace.`;
  });
}
