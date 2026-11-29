"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, type ServiceDeps } from "@/server/context";
import * as shopping from "@/server/services/shopping";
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

const uuid = (v: FormDataEntryValue | null) => z.string().uuid().parse(v);

export async function createListAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => shopping.createShoppingList(d, {
      name: String(form.get("name") ?? ""),
      visibility: form.get("private") === "on" ? "private" : "workspace",
    }));
    return "Lista criada.";
  });
}

export async function addItemsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const r = await withDeps((d) => shopping.addShoppingItems(d, uuid(form.get("listId")), String(form.get("text") ?? ""), String(form.get("category") ?? "") || null));
    return r.merged ? `${r.added} novo(s); ${r.merged} já estava(m) na lista (quantidade somada).` : undefined;
  });
}

export async function toggleItemAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => { await withDeps((d) => shopping.setItemChecked(d, uuid(form.get("id")), form.get("checked") === "true")); return undefined; });
}

export async function removeItemAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => shopping.removeShoppingItem(d, uuid(form.get("id")))))) throw new DomainError("forbidden", "Sem permissão para remover este item.");
    return undefined;
  });
}

export async function clearCheckedAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const n = await withDeps((d) => shopping.clearChecked(d, uuid(form.get("listId"))));
    return n ? `${n} item(ns) comprado(s) removido(s).` : "Nada para limpar.";
  });
}

export async function archiveListAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => shopping.archiveShoppingList(d, uuid(form.get("listId")))))) throw new DomainError("forbidden", "Só quem criou a lista (ou um administrador) pode arquivá-la.");
    return "Lista arquivada.";
  });
}
