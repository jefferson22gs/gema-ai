import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import { buildInsights, loadInsightInputs, type InsightDraft, type InsightKind } from "../insights/generators";
import { createTask } from "./tasks";

/**
 * Feed de insights do titular (INS-01). Sempre sob RLS (db.asUser): o usuário só lê, gera e altera
 * os próprios insights no workspace atual. Dedupe por (workspace, usuário, tipo, chave do período):
 * gerar de novo não duplica nem "ressuscita" um insight dispensado.
 */
export interface InsightRow {
  id: string;
  kind: InsightKind;
  period_key: string;
  title: string;
  explanation: string;
  source: InsightDraft["source"];
  confidence: number;
  severity: InsightDraft["severity"];
  status: "new" | "dismissed" | "converted";
  task_id: string | null;
  created_at: Date;
}

const COLS = "id, kind, period_key, title, explanation, source, confidence::float8 as confidence, severity, status, task_id, created_at";

export async function persistInsights({ q, ctx }: ServiceDeps, drafts: InsightDraft[]): Promise<{ created: number; existing: number }> {
  let created = 0;
  for (const d of drafts) {
    const rows = await q.query<{ id: string }>(
      `insert into insights (workspace_id, user_id, kind, period_key, title, explanation, source, confidence, severity)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (workspace_id, user_id, kind, period_key) do nothing returning id`,
      [ctx.workspaceId, ctx.userId, d.kind, d.periodKey.slice(0, 120), d.title.slice(0, 160), d.explanation.slice(0, 1000), JSON.stringify(d.source), d.confidence, d.severity],
    );
    if (rows.length) created++;
  }
  return { created, existing: drafts.length - created };
}

/** Calcula (motor determinístico) e persiste os insights do titular. */
export async function generateInsights(deps: ServiceDeps): Promise<{ created: number; existing: number }> {
  const today = localDateString(deps.ctx.now, deps.ctx.timezone);
  const inputs = await loadInsightInputs(deps.q, { workspaceId: deps.ctx.workspaceId, ownerId: deps.ctx.userId }, today, deps.ctx.now);
  return persistInsights(deps, buildInsights(inputs));
}

export async function listInsights({ q, ctx }: ServiceDeps, status: "new" | "all" = "new", limit = 50): Promise<InsightRow[]> {
  return q.query<InsightRow>(
    `select ${COLS} from insights where workspace_id = $1 and user_id = $2 and ($3 = 'all' or status = 'new')
     order by case status when 'new' then 0 else 1 end, created_at desc limit $4`,
    [ctx.workspaceId, ctx.userId, status, Math.min(limit, 200)],
  );
}

export async function dismissInsight({ q, ctx }: ServiceDeps, id: string): Promise<void> {
  const rows = await q.query(
    "update insights set status = 'dismissed', dismissed_at = $4 where id = $1 and workspace_id = $2 and user_id = $3 and status = 'new' returning id",
    [id, ctx.workspaceId, ctx.userId, ctx.now],
  );
  if (!rows.length) throw new DomainError("not_found", "Insight não encontrado ou já tratado.");
}

/** Cria uma tarefa a partir do insight (idempotente por insight) e marca como convertido. */
export async function convertInsightToTask(deps: ServiceDeps, id: string): Promise<{ taskId: string }> {
  const [ins] = await deps.q.query<InsightRow>(`select ${COLS} from insights where id = $1 and workspace_id = $2 and user_id = $3`, [id, deps.ctx.workspaceId, deps.ctx.userId]);
  if (!ins) throw new DomainError("not_found", "Insight não encontrado.");
  if (ins.status === "converted" && ins.task_id) return { taskId: ins.task_id };
  if (ins.status === "dismissed") throw new DomainError("invalid", "Este insight foi dispensado.");
  const { task } = await createTask(deps, {
    title: ins.title,
    notes: `${ins.explanation}\n\nOrigem: insight ${ins.kind} (${ins.source.rule}) — ${ins.source.formula}.`,
    priority: ins.severity === "critical" ? "high" : "medium",
    source: "automation",
    idempotencyKey: `insight:${ins.id}`,
  });
  await deps.q.query("update insights set status = 'converted', task_id = $2, converted_at = $3 where id = $1", [ins.id, task.id, deps.ctx.now]);
  return { taskId: task.id };
}
