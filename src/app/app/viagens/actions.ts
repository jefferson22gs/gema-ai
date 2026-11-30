"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { toCents } from "@/lib/money";
import { auditAsUser, DomainError, type ServiceDeps } from "@/server/context";
import * as trips from "@/server/services/trips";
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
    console.error("[viagens]", e instanceof Error ? e.message : e);
    return { error: "Não foi possível salvar. Tente novamente." };
  }
}

const uuid = (v: FormDataEntryValue | null) => z.string().uuid().parse(v);
const text = (form: FormData, key: string) => String(form.get(key) ?? "");

function tripInput(form: FormData): trips.TripInput {
  return {
    name: text(form, "name"),
    destination: text(form, "destination"),
    startsOn: text(form, "startsOn"),
    endsOn: text(form, "endsOn"),
    notes: text(form, "notes"),
    visibility: form.get("private") === "on" ? "private" : "workspace",
  };
}

export async function createTripAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string | undefined;
  const r = await act(async () => {
    id = await withDeps(async (d) => {
      const tripId = await trips.createTrip(d, tripInput(form));
      await auditAsUser(d.q, { workspaceId: d.ctx.workspaceId, action: "trip.created", resourceType: "trip", resourceId: tripId });
      return tripId;
    });
    return "Viagem criada.";
  });
  if (r.ok && id) redirect(`/app/viagens/${id}`);
  return r;
}

export async function updateTripAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.updateTrip(d, uuid(form.get("tripId")), tripInput(form)));
    return "Viagem atualizada.";
  });
}

export async function deleteTripAction(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await act(async () => {
    const id = uuid(form.get("tripId"));
    const ok = await withDeps(async (d) => {
      const removed = await trips.deleteTrip(d, id);
      if (removed) await auditAsUser(d.q, { workspaceId: d.ctx.workspaceId, action: "trip.deleted", resourceType: "trip", resourceId: id });
      return removed;
    });
    if (!ok) throw new DomainError("forbidden", "Só quem criou a viagem (ou um administrador) pode excluí-la.");
    return "Viagem excluída.";
  });
  if (r.ok) redirect("/app/viagens");
  return r;
}

export async function addParticipantAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.addParticipant(d, uuid(form.get("tripId")), uuid(form.get("userId"))));
    return "Participante adicionado.";
  });
}

export async function removeParticipantAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const ok = await withDeps((d) => trips.removeParticipant(d, uuid(form.get("tripId")), uuid(form.get("userId"))));
    if (!ok) throw new DomainError("forbidden", "Sem permissão para remover este participante.");
    return undefined;
  });
}

export async function addItineraryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.addItineraryItem(d, uuid(form.get("tripId")), {
      day: text(form, "day"), startsAt: text(form, "startsAt"), title: text(form, "title"), place: text(form, "place"), notes: text(form, "notes"),
    }));
    return "Adicionado ao roteiro.";
  });
}

export async function updateItineraryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.updateItineraryItem(d, uuid(form.get("id")), {
      day: text(form, "day"), startsAt: text(form, "startsAt"), title: text(form, "title"), place: text(form, "place"), notes: text(form, "notes"),
    }));
    return "Roteiro atualizado.";
  });
}

export async function removeItineraryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => trips.removeItineraryItem(d, uuid(form.get("id")))))) throw new DomainError("forbidden", "Sem permissão para remover.");
    return undefined;
  });
}

export async function setBudgetAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const raw = text(form, "planned").trim();
    const cents = raw === "0" || raw === "0,00" ? 0 : toCents(raw);
    if (cents === null) throw new DomainError("invalid", "Valor inválido. Use, por exemplo, 1.500,00.");
    await withDeps((d) => trips.setBudgetLine(d, uuid(form.get("tripId")), text(form, "category"), cents));
    return "Orçamento salvo.";
  });
}

export async function removeBudgetAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.removeBudgetLine(d, uuid(form.get("tripId")), text(form, "category")));
    return undefined;
  });
}

export async function linkExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.linkExpense(d, uuid(form.get("tripId")), uuid(form.get("transactionId")), text(form, "category")));
    return "Gasto vinculado à viagem.";
  });
}

export async function unlinkExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => trips.unlinkExpense(d, uuid(form.get("id")))))) throw new DomainError("forbidden", "Sem permissão para desvincular.");
    return "Gasto desvinculado (o lançamento continua no financeiro).";
  });
}

export async function addChecklistAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    const doc = text(form, "documentId");
    await withDeps((d) => trips.addChecklistItem(d, uuid(form.get("tripId")), {
      label: text(form, "label"), section: text(form, "section") || "other", documentId: doc ? uuid(doc) : null,
    }));
    return undefined;
  });
}

export async function toggleChecklistAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    await withDeps((d) => trips.setChecklistChecked(d, uuid(form.get("id")), form.get("checked") === "true"));
    return undefined;
  });
}

export async function removeChecklistAction(_: ActionState, form: FormData): Promise<ActionState> {
  return act(async () => {
    if (!(await withDeps((d) => trips.removeChecklistItem(d, uuid(form.get("id")))))) throw new DomainError("forbidden", "Sem permissão para remover.");
    return undefined;
  });
}
