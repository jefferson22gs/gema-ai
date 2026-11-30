import type { Database } from "@/lib/db/types";
import { auditAsService } from "../context";
import { requeueDead } from "../jobs/queue";

/**
 * ADM-01: feature flags com efeito real, orientação de agentes versionada e health dos componentes.
 * Leituras com cache curto em memória (por instância) para não consultar o banco a cada requisição.
 */
const TTL_MS = 30_000;
let flagCache: { at: number; flags: Map<string, boolean> } | null = null;

export async function isEnabled(db: Database, key: string, fallback = true): Promise<boolean> {
  if (!flagCache || Date.now() - flagCache.at > TTL_MS) {
    try {
      const rows = await db.asService((q) => q.query<{ key: string; enabled: boolean }>("select key, enabled from feature_flags"));
      flagCache = { at: Date.now(), flags: new Map(rows.map((r) => [r.key, r.enabled])) };
    } catch {
      return fallback; // banco indisponível: não derruba a funcionalidade por causa da flag
    }
  }
  return flagCache.flags.get(key) ?? fallback;
}

export function resetControlCache() {
  flagCache = null;
  promptCache = null;
}

export async function setFlag(db: Database, adminId: string, key: string, enabled: boolean) {
  await db.asService(async (q) => {
    const rows = await q.query("update feature_flags set enabled = $2, updated_by = $3, updated_at = now() where key = $1 returning key", [key, enabled, adminId]);
    if (!rows.length) throw new Error("Flag inexistente.");
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.flag.changed', 'feature_flag', $2, $3)",
      [adminId, key, JSON.stringify({ enabled })]);
  });
  resetControlCache();
}

let promptCache: { at: number; byAgent: Map<string, { version: number; instructions: string }> } | null = null;

export async function activeAgentInstructions(db: Database, agent: string): Promise<{ version: number; instructions: string } | null> {
  if (!promptCache || Date.now() - promptCache.at > TTL_MS) {
    try {
      const rows = await db.asService((q) => q.query<{ agent: string; version: number; instructions: string }>("select agent, version, instructions from agent_prompt_versions where active"));
      promptCache = { at: Date.now(), byAgent: new Map(rows.map((r) => [r.agent, { version: r.version, instructions: r.instructions }])) };
    } catch {
      return null;
    }
  }
  return promptCache.byAgent.get(agent) ?? null;
}

/** Cria nova versão e ativa (a anterior fica no histórico, desativada). Auditado. */
export async function publishAgentInstructions(db: Database, adminId: string, agent: string, instructions: string): Promise<number> {
  const text = instructions.trim();
  if (!text || text.length > 2000) throw new Error("Orientação deve ter de 1 a 2000 caracteres.");
  const version = await db.asService(async (q) => {
    const [{ next }] = await q.query<{ next: number }>("select coalesce(max(version), 0) + 1 as next from agent_prompt_versions where agent = $1", [agent]);
    await q.query("update agent_prompt_versions set active = false where agent = $1 and active", [agent]);
    await q.query("insert into agent_prompt_versions (agent, version, instructions, active, created_by) values ($1, $2, $3, true, $4)", [agent, next, text, adminId]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.agent_prompt.published', 'agent', $2, $3)",
      [adminId, agent, JSON.stringify({ version: next })]);
    return next;
  });
  resetControlCache();
  return version;
}

/** Reativa uma versão anterior (rollback), auditado. */
export async function activateAgentVersion(db: Database, adminId: string, agent: string, version: number) {
  await db.asService(async (q) => {
    const exists = await q.query("select 1 from agent_prompt_versions where agent = $1 and version = $2", [agent, version]);
    if (!exists.length) throw new Error("Versão inexistente.");
    await q.query("update agent_prompt_versions set active = false where agent = $1 and active", [agent]);
    await q.query("update agent_prompt_versions set active = true where agent = $1 and version = $2", [agent, version]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.agent_prompt.activated', 'agent', $2, $3)",
      [adminId, agent, JSON.stringify({ version })]);
  });
  resetControlCache();
}

export async function agentPromptHistory(db: Database) {
  return db.asService((q) => q.query<{ agent: string; version: number; instructions: string; active: boolean; created_at: Date }>(
    "select agent, version, instructions, active, created_at from agent_prompt_versions order by agent, version desc",
  ));
}

export interface HealthCheck {
  key: string;
  label: string;
  status: "ok" | "degraded" | "down" | "not_configured";
  detail: string;
}

/** Saúde real a partir do próprio banco (filas, outbox, webhooks, jobs) — sem chamar provedores externos. */
export async function systemHealth(db: Database): Promise<HealthCheck[]> {
  const out: HealthCheck[] = [];
  const started = Date.now();
  try {
    const [r] = await db.asService((q) => q.query<{
      jobs_dead: number; jobs_stuck: number; jobs_pending_old: number; outbox_dead: number; outbox_pending_old: number;
      wh_rejected_24h: number; wh_failed_24h: number; ai_fail_rate: number | null; ai_calls_1h: number;
    }>(`select
        (select count(*) from system_jobs where status = 'dead')::int as jobs_dead,
        (select count(*) from system_jobs where status = 'running' and locked_at < now() - interval '15 minutes')::int as jobs_stuck,
        (select count(*) from system_jobs where status = 'pending' and run_after < now() - interval '10 minutes')::int as jobs_pending_old,
        (select count(*) from notification_outbox where status = 'dead')::int as outbox_dead,
        (select count(*) from notification_outbox where status = 'pending' and next_attempt_at < now() - interval '10 minutes')::int as outbox_pending_old,
        (select count(*) from provider_webhook_events where not signature_valid and received_at > now() - interval '24 hours')::int as wh_rejected_24h,
        (select count(*) from provider_webhook_events where status = 'failed' and received_at > now() - interval '24 hours')::int as wh_failed_24h,
        (select round(100.0 * count(*) filter (where not succeeded) / nullif(count(*), 0), 1) from ai_usage where created_at > now() - interval '1 hour')::float8 as ai_fail_rate,
        (select count(*) from ai_usage where created_at > now() - interval '1 hour')::int as ai_calls_1h`));
    out.push({ key: "database", label: "Banco de dados", status: "ok", detail: `respondeu em ${Date.now() - started} ms` });
    out.push({
      key: "jobs", label: "Fila de jobs",
      status: r.jobs_stuck > 0 || r.jobs_pending_old > 20 ? "degraded" : "ok",
      detail: `${r.jobs_dead} em dead-letter · ${r.jobs_stuck} travados · ${r.jobs_pending_old} atrasados (>10 min)`,
    });
    out.push({
      key: "outbox", label: "Notificações",
      status: r.outbox_pending_old > 50 ? "degraded" : "ok",
      detail: `${r.outbox_dead} mortas · ${r.outbox_pending_old} atrasadas`,
    });
    out.push({
      key: "webhooks", label: "Webhooks (24 h)",
      status: r.wh_failed_24h > 10 ? "degraded" : "ok",
      detail: `${r.wh_rejected_24h} com assinatura inválida · ${r.wh_failed_24h} com falha de processamento`,
    });
    out.push({
      key: "ai", label: "IA (última hora)",
      status: r.ai_calls_1h === 0 ? "ok" : (r.ai_fail_rate ?? 0) > 20 ? "degraded" : "ok",
      detail: r.ai_calls_1h ? `${r.ai_calls_1h} chamadas · ${r.ai_fail_rate ?? 0}% de falha` : "sem chamadas",
    });
  } catch {
    out.push({ key: "database", label: "Banco de dados", status: "down", detail: "sem resposta" });
  }
  return out;
}

// ---------------------------------------------------------------- Dead-letter (OPS-01)

export interface DeadJob { id: string; kind: string; attempts: number; last_error: string | null; updated_at: Date }

/** Jobs que esgotaram as tentativas. Payload NÃO é exibido (pode conter dados pessoais); só tipo, erro e tentativas. */
export async function listDeadJobs(db: Database, limit = 50): Promise<DeadJob[]> {
  return db.asService((q) => q.query<DeadJob>(
    "select id, kind, attempts, left(coalesce(last_error, ''), 300) as last_error, updated_at from system_jobs where status = 'dead' order by updated_at desc limit $1",
    [Math.min(limit, 200)],
  ));
}

/** Recoloca um job morto na fila (zera tentativas). Auditado com o administrador. */
export async function requeueDeadJob(db: Database, adminId: string, jobId: string): Promise<boolean> {
  return db.asService(async (q) => {
    const [job] = await q.query<{ kind: string }>("select kind from system_jobs where id = $1 and status = 'dead'", [jobId]);
    if (!job || !(await requeueDead(q, jobId))) return false;
    await auditAsService(q, { workspaceId: null, actorId: adminId, actorType: "admin", action: "job.requeued", resourceType: "system_job", resourceId: jobId, metadata: { kind: job.kind } });
    return true;
  });
}
