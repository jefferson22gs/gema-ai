import type { Database, Queryable } from "@/lib/db/types";

/**
 * Registro de consentimento (LGPD art. 8º): concessão e revogação ficam no histórico `consent_records`
 * com versão do texto e origem. Só grava quando o estado muda (marcar a mesma opção de novo não duplica).
 */
export type ConsentType = "terms" | "privacy" | "marketing_email" | "whatsapp_optin" | "ai_memory" | "push";

/** Versão do texto de cada consentimento exibido ao titular (mudar o texto ⇒ nova versão). */
export const CONSENT_VERSION: Record<ConsentType, string> = {
  terms: "2026-11-19", privacy: "2026-11-19", marketing_email: "2026-11-30", whatsapp_optin: "2026-11-27", ai_memory: "2026-11-30", push: "2026-11-30",
};

export async function recordConsentChange(q: Queryable, userId: string, type: ConsentType, granted: boolean, source = "web"): Promise<boolean> {
  const [last] = await q.query<{ granted: boolean }>(
    "select granted from consent_records where user_id = $1 and consent_type = $2 order by created_at desc, id desc limit 1", [userId, type],
  );
  // Sem histórico e revogando: nada a revogar (nunca concedeu).
  if ((last && last.granted === granted) || (!last && !granted)) return false;
  await q.query(
    "insert into consent_records (user_id, consent_type, granted, version, source) values ($1, $2, $3, $4, $5)",
    [userId, type, granted, CONSENT_VERSION[type], source],
  );
  return true;
}

export async function currentConsents(q: Queryable, userId: string): Promise<Partial<Record<ConsentType, { granted: boolean; at: Date; version: string }>>> {
  const rows = await q.query<{ consent_type: ConsentType; granted: boolean; created_at: Date; version: string }>(
    `select distinct on (consent_type) consent_type, granted, created_at, version from consent_records
     where user_id = $1 order by consent_type, created_at desc, id desc`,
    [userId],
  );
  return Object.fromEntries(rows.map((r) => [r.consent_type, { granted: r.granted, at: r.created_at, version: r.version }]));
}

// ---------------------------------------------------------------- Retenção

export interface PurgeResult {
  aiMessages: number;
  aiUsageDetails: number;
  rateLimits: number;
  linkAttempts: number;
  webhookPayloads: number;
  softDeleted: number;
}

/**
 * Expurgo por retenção (job diário, service role). Cada regra é explícita e conservadora:
 * - mensagens de conversas (assistente e WhatsApp) mais antigas que `workspaces.ai_retention_days` (padrão 90);
 * - contadores de limite de requisições (guardam IP) com mais de 2 dias;
 * - tentativas de vinculação do WhatsApp (guardam telefone) com mais de 30 dias;
 * - corpo de webhooks processados com mais de 30 dias (o registro de dedupe fica, sem payload);
 * - lançamentos/contatos/documentos excluídos (soft-delete) há mais de 30 dias são removidos de vez.
 * Documentos com `retention_until` no futuro nunca são removidos.
 */
export async function purgeByRetention(db: Database, now = new Date()): Promise<PurgeResult> {
  return db.asService(async (q) => {
    const count = async (sql: string, params: unknown[] = []) => (await q.query(sql, params)).length;
    const aiMessages = await count(
      `delete from messages m using conversations c, workspaces w
       where c.id = m.conversation_id and w.id = c.workspace_id and m.created_at < $1::timestamptz - make_interval(days => w.ai_retention_days)
       returning m.id`, [now],
    );
    const aiUsageDetails = 0; // ai_usage guarda só métricas (tokens, custo), sem conteúdo: mantido para cobrança e auditoria.
    const rateLimits = await count("delete from rate_limits where window_start < $1::timestamptz - interval '2 days' returning 1", [now]);
    const linkAttempts = await count("delete from channel_link_attempts where created_at < $1::timestamptz - interval '30 days' returning 1", [now]);
    const webhookPayloads = await count(
      "update provider_webhook_events set payload = '{}'::jsonb where received_at < $1::timestamptz - interval '30 days' and status <> 'received' and payload is not null and payload <> '{}'::jsonb returning 1", [now],
    );
    const softDeleted =
      (await count("delete from transactions where deleted_at < $1::timestamptz - interval '30 days' returning 1", [now])) +
      (await count("delete from contacts where deleted_at < $1::timestamptz - interval '30 days' returning 1", [now])) +
      (await count(
        "delete from documents where deleted_at < $1::timestamptz - interval '30 days' and (retention_until is null or retention_until < $1::date) returning 1", [now],
      ));
    return { aiMessages, aiUsageDetails, rateLimits, linkAttempts, webhookPayloads, softDeleted };
  });
}
