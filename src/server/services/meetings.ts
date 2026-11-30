import { createHash } from "node:crypto";
import { localDateString, zonedToUtc } from "@/lib/time";
import { DomainError, auditAsUser, type ActorContext, type ServiceDeps } from "../context";
import { parseMeetingMinutes, MAX_MINUTES_CHARS, type MeetingMinutes } from "../meetings/minutes";
import { createTask } from "./tasks";

/**
 * AG-03: o titular cola a ata/transcrição, confere a prévia e escolhe quais itens viram tarefa.
 * As tarefas são PRIVADAS do titular (o responsável citado vai nas notas — não atribui a outra pessoa sem convite),
 * idempotentes pela ata + linha (reenviar a mesma ata não duplica). Decisões ficam nas notas de cada tarefa.
 */
export function previewMinutes(ctx: Pick<ActorContext, "now" | "timezone">, text: string): MeetingMinutes {
  const t = text.trim();
  if (!t) throw new DomainError("invalid", "Cole a ata ou transcrição da reunião.");
  if (t.length > MAX_MINUTES_CHARS) throw new DomainError("invalid", "Texto muito longo (máximo de 60 mil caracteres).");
  return parseMeetingMinutes(t, localDateString(ctx.now, ctx.timezone));
}

export async function createTasksFromMinutes(
  deps: ServiceDeps,
  input: { text: string; meetingTitle?: string; lines: number[] },
): Promise<{ created: number; existing: number }> {
  const minutes = previewMinutes(deps.ctx, input.text);
  const chosen = minutes.actions.filter((a) => input.lines.includes(a.line));
  if (!chosen.length) throw new DomainError("invalid", "Escolha ao menos um item de ação.");
  const digest = createHash("sha256").update(input.text.trim()).digest("hex").slice(0, 16);
  const title = (input.meetingTitle ?? "").trim().slice(0, 120) || "reunião";
  const decisions = minutes.decisions.map((d) => `• ${d.text}`).join("\n");
  let created = 0;
  let existing = 0;
  for (const a of chosen) {
    const notes = [
      `Origem: ata "${title}" (linha ${a.line}).`,
      a.owner ? `Responsável citado na ata: ${a.owner}.` : null,
      decisions ? `Decisões da reunião:\n${decisions}` : null,
    ].filter(Boolean).join("\n").slice(0, 2000);
    const r = await createTask(deps, {
      title: a.title,
      notes,
      dueAt: a.dueDate ? zonedToUtc(a.dueDate, "18:00", deps.ctx.timezone) : null,
      source: "manual",
      tags: ["reuniao"],
      idempotencyKey: `minutes:${digest}:${a.line}`,
    });
    if (r.created) created++;
    else existing++;
  }
  await auditAsUser(deps.q, { workspaceId: deps.ctx.workspaceId, action: "meeting.tasks_created", metadata: { created, existing, digest } });
  return { created, existing };
}
