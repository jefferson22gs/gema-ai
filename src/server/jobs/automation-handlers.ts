import "server-only";
import { db } from "@/lib/db";
import type { Database } from "@/lib/db/types";
import { DEFAULT_TIMEZONE } from "@/lib/time";
import { runDueFlows } from "../automations/rules-v2";
import { generateInsights } from "../services/insights";
import { enqueue, type JobHandler } from "./queue";

/**
 * Handlers da fila para regras genéricas (AUT-02/03) e insights (INS-01).
 * Merge em JOB_HANDLERS: `{ ...JOB_HANDLERS, ...AUTOMATION_JOB_HANDLERS }`.
 * Enfileiramento sugerido no cron (/api/automations/dispatch), idempotente por janela:
 *   enqueue(q, "automations.flows.run", {}, { dedupeKey: `flows:${now.toISOString().slice(0, 15)}` })  // a cada 10 min
 *   enqueue(q, "insights.schedule", {}, { dedupeKey: `ins:schedule:${now.toISOString().slice(0, 10)}` }) // diário
 */
export function automationJobHandlers(database: Database): Record<string, JobHandler> {
  return {
    /** Regras genéricas vencidas (service role, cada consulta filtrada pelo workspace e titular da regra). */
    "automations.flows.run": async () => {
      await runDueFlows(database, new Date());
    },
    /** Diário: um job de geração por titular ativo (membro do workspace e com dados financeiros/documentos). */
    "insights.schedule": async () => {
      const day = new Date().toISOString().slice(0, 10);
      const owners = await database.asService((q) =>
        q.query<{ owner_id: string; workspace_id: string; timezone: string | null }>(
          `select distinct x.owner_id, x.workspace_id, p.timezone from (
             select owner_id, workspace_id from transactions where deleted_at is null and created_at > now() - interval '120 days'
             union select owner_id, workspace_id from goals where status = 'active'
             union select owner_id, workspace_id from documents where deleted_at is null and expires_on is not null
             union select owner_id, workspace_id from credit_cards where archived_at is null
           ) x join workspace_members m on m.workspace_id = x.workspace_id and m.user_id = x.owner_id
           join workspaces w on w.id = x.workspace_id and w.deleted_at is null
           left join profiles p on p.id = x.owner_id limit 5000`,
        ),
      );
      for (const o of owners) {
        await database.asService((q) =>
          enqueue(q, "insights.generate", { userId: o.owner_id, workspaceId: o.workspace_id, timezone: o.timezone || DEFAULT_TIMEZONE }, { dedupeKey: `ins:${o.owner_id}:${o.workspace_id}:${day}` }),
        );
      }
    },
    /** Gera insights de um titular sob RLS (db.asUser), nunca com acesso amplo. */
    "insights.generate": async (payload) => {
      const userId = String(payload.userId ?? "");
      const workspaceId = String(payload.workspaceId ?? "");
      if (!userId || !workspaceId) throw new Error("payload inválido");
      await database.asUser(userId, (q) =>
        generateInsights({ q, ctx: { userId, workspaceId, timezone: String(payload.timezone ?? DEFAULT_TIMEZONE), now: new Date(), channel: "automation" } }),
      );
    },
  };
}

export const AUTOMATION_JOB_HANDLERS: Record<string, JobHandler> = automationJobHandlers(db);
