"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { auditAsUser, DomainError, type ServiceDeps } from "@/server/context";
import * as lib from "@/server/services/document-library";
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
    if (e instanceof DomainError) return { error: e.message };
    if (e instanceof z.ZodError) return { error: "Dados inválidos." };
    console.error("[documentos]", e instanceof Error ? e.message : e);
    return { error: "Não foi possível salvar. Tente novamente." };
  }
}

const uuid = (v: FormDataEntryValue | null) => z.string().uuid().parse(v);
const optUuid = (v: FormDataEntryValue | null) => (v && String(v) !== "" ? uuid(v) : null);
const text = (form: FormData, key: string) => String(form.get(key) ?? "");

export async function createFolderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => lib.createFolder(d, {
      name: text(form, "name"),
      parentId: optUuid(form.get("parentId")),
      visibility: form.get("shared") === "on" ? "workspace" : "private",
    }));
    return "Pasta criada.";
  });
}

export async function renameFolderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => lib.updateFolder(d, uuid(form.get("id")), {
      name: text(form, "name"),
      visibility: form.get("shared") === "on" ? "workspace" : "private",
    }));
    return "Pasta atualizada.";
  });
}

export async function deleteFolderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const ok = await withDeps((d) => lib.deleteFolder(d, uuid(form.get("id"))));
    if (!ok) throw new DomainError("forbidden", "Só quem criou a pasta (ou um administrador, se compartilhada) pode excluí-la.");
    return "Pasta excluída. Os documentos continuam em “Sem pasta”.";
  });
}

export async function updateDocumentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const id = uuid(form.get("id"));
    const alertRaw = text(form, "alertDays").trim();
    const noAlert = form.get("noAlert") === "on";
    const alertDaysBefore = noAlert ? null : alertRaw === "" ? 30 : Number(alertRaw);
    if (alertDaysBefore !== null && !Number.isInteger(alertDaysBefore)) throw new DomainError("invalid", "Aviso deve ser um número inteiro de dias.");
    const folderId = optUuid(form.get("folderId"));
    await withDeps(async (d) => {
      await lib.updateDocumentMeta(d, id, {
        title: text(form, "title"),
        kind: text(form, "kind"),
        expiresOn: text(form, "expiresOn").trim() || null,
        alertDaysBefore,
      });
      await lib.moveDocument(d, id, folderId);
      await auditAsUser(d.q, { workspaceId: d.ctx.workspaceId, action: "document.updated", resourceType: "document", resourceId: id });
    });
    return "Documento atualizado.";
  });
}
