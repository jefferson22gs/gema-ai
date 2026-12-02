"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { activateAgentVersion, publishAgentInstructions, setFlag } from "@/server/admin/control";
import { AGENTS } from "@/server/ai/agents";
import { requireAdminPermission } from "@/server/session";

export interface AdminState {
  ok?: string;
  error?: string;
}

export async function toggleFlagAction(form: FormData) {
  const s = await requireAdminPermission("settings.manage");
  const key = z.string().regex(/^[a-z0-9_.]{2,60}$/).parse(form.get("key"));
  await setFlag(db, s.userId, key, form.get("enabled") === "true");
  refresh();
}

const agentKey = z.string().refine((a) => AGENTS.some((x) => x.key === a), "Agente inválido.");

export async function publishPromptAction(_: AdminState, form: FormData): Promise<AdminState> {
  const s = await requireAdminPermission("ai.manage");
  const agent = agentKey.safeParse(form.get("agent"));
  if (!agent.success) return { error: "Agente inválido." };
  try {
    const v = await publishAgentInstructions(db, s.userId, agent.data, String(form.get("instructions") ?? ""));
    refresh();
    return { ok: `Versão ${v} publicada e ativa.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Não foi possível publicar." };
  }
}

export async function activateVersionAction(form: FormData) {
  const s = await requireAdminPermission("ai.manage");
  const agent = agentKey.parse(form.get("agent"));
  const version = z.coerce.number().int().positive().parse(form.get("version"));
  await activateAgentVersion(db, s.userId, agent, version);
  refresh();
}
