import type { Database } from "@/lib/db/types";

/**
 * Central de WhatsApp do Super Admin (V5 §4) — dados AGREGADOS do número único. Nunca lê conteúdo de mensagem:
 * conversas privadas só pela Central de Conversas do workspace, com concessão temporária e auditoria.
 * Telefones saem mascarados.
 */
export function maskPhone(e164: string): string {
  const d = e164.replace(/\D/g, "");
  if (d.length < 8) return "••••";
  return `+${d.slice(0, 4)} •••• ${d.slice(-4)}`;
}

export interface WhatsAppOverview {
  linked: number;
  pending: number;
  revoked: number;
  active7d: number;
  inbound24h: number;
  outbound24h: number;
  failedDeliveries24h: number;
  queue: { pending: number; running: number; failed: number; dead: number; succeeded24h: number; avgSeconds24h: number | null };
  ai24h: { calls: number; costUsd: number; failures: number };
  approvalsPending: number;
  lastInboundAt: Date | null;
}

const WA_KINDS = ["whatsapp.inbound", "whatsapp.reply"];

export async function whatsappOverview(db: Database, providers: string[], now = new Date()): Promise<WhatsAppOverview> {
  return db.asService(async (q) => {
    const [acc] = await q.query<{ linked: number; pending: number; revoked: number; active7d: number; last_inbound_at: Date | null }>(
      `select count(*) filter (where status = 'verified')::int as linked,
              count(*) filter (where status = 'pending_verification')::int as pending,
              count(*) filter (where status = 'revoked')::int as revoked,
              count(*) filter (where status = 'verified' and last_inbound_at > $2::timestamptz - interval '7 days')::int as active7d,
              max(last_inbound_at) as last_inbound_at
       from channel_accounts where provider = any($1::text[])`,
      [providers, now],
    );
    const [msg] = await q.query<{ inbound: number; outbound: number }>(
      `select count(*) filter (where m.role = 'user')::int as inbound, count(*) filter (where m.role = 'assistant')::int as outbound
       from messages m join conversations c on c.id = m.conversation_id
       where c.channel = 'whatsapp' and m.created_at > $1::timestamptz - interval '24 hours'`,
      [now],
    );
    const [deliv] = await q.query<{ failed: number }>(
      "select count(*)::int as failed from notification_deliveries where channel = 'whatsapp' and status in ('failed', 'bounced') and updated_at > $1::timestamptz - interval '24 hours'",
      [now],
    );
    const [jobs] = await q.query<{ pending: number; running: number; failed: number; dead: number; succeeded24h: number; avg: number | null }>(
      `select count(*) filter (where status = 'pending')::int as pending,
              count(*) filter (where status = 'running')::int as running,
              count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where status = 'dead')::int as dead,
              count(*) filter (where status = 'succeeded' and updated_at > $2::timestamptz - interval '24 hours')::int as "succeeded24h",
              avg(extract(epoch from (updated_at - created_at))) filter (where status = 'succeeded' and updated_at > $2::timestamptz - interval '24 hours')::float as avg
       from system_jobs where kind = any($1::text[])`,
      [WA_KINDS, now],
    );
    const [ai] = await q.query<{ calls: number; cost: number; failures: number }>(
      `select count(*)::int as calls, coalesce(sum(u.estimated_cost_usd), 0)::float as cost, count(*) filter (where not u.succeeded)::int as failures
       from ai_usage u where u.created_at > $1::timestamptz - interval '24 hours'
         and exists (select 1 from channel_accounts a where a.user_id = u.user_id and a.status = 'verified')`,
      [now],
    );
    const [ap] = await q.query<{ n: number }>(
      "select count(*)::int as n from ai_tool_executions where requires_app_approval and status = 'awaiting_confirmation'",
    );
    return {
      linked: acc.linked, pending: acc.pending, revoked: acc.revoked, active7d: acc.active7d, lastInboundAt: acc.last_inbound_at,
      inbound24h: msg.inbound, outbound24h: msg.outbound, failedDeliveries24h: deliv.failed,
      queue: { pending: jobs.pending, running: jobs.running, failed: jobs.failed, dead: jobs.dead, succeeded24h: jobs.succeeded24h, avgSeconds24h: jobs.avg === null ? null : Math.round(jobs.avg * 10) / 10 },
      ai24h: { calls: ai.calls, costUsd: Math.round(ai.cost * 10000) / 10000, failures: ai.failures },
      approvalsPending: ap.n,
    };
  });
}

export interface LinkedClient {
  channelId: string;
  name: string;
  phoneMasked: string;
  plan: string | null;
  subscription: string | null;
  linkedAt: Date | null;
  lastInboundAt: Date | null;
  status: string;
  aiCalls30d: number;
}

export async function linkedClients(db: Database, opts: { search?: string; limit?: number } = {}): Promise<LinkedClient[]> {
  const search = (opts.search ?? "").trim().slice(0, 80);
  const rows = await db.asService((q) =>
    q.query<{ id: string; name: string | null; address: string; plan_id: string | null; sub_status: string | null; verified_at: Date | null; last_inbound_at: Date | null; status: string; ai_calls: number }>(
      `select a.id, p.full_name as name, a.address, w.plan_id, s.status as sub_status, a.verified_at, a.last_inbound_at, a.status,
              (select count(*)::int from ai_usage u where u.user_id = a.user_id and u.created_at > now() - interval '30 days') as ai_calls
       from channel_accounts a
       join profiles p on p.id = a.user_id
       join workspaces w on w.id = a.workspace_id
       left join lateral (select status from subscriptions where workspace_id = w.id order by created_at desc limit 1) s on true
       where a.provider <> 'dashboard' and ($1 = '' or p.full_name ilike '%' || $1 || '%' or right(a.address, 4) = $1)
       order by a.last_inbound_at desc nulls last limit $2`,
      [search, Math.min(Math.max(opts.limit ?? 100, 1), 500)],
    ),
  );
  return rows.map((r) => ({
    channelId: r.id, name: r.name ?? "Sem nome", phoneMasked: maskPhone(r.address), plan: r.plan_id, subscription: r.sub_status,
    linkedAt: r.verified_at, lastInboundAt: r.last_inbound_at, status: r.status, aiCalls30d: r.ai_calls,
  }));
}

/**
 * Revogação administrativa de um vínculo (abuso, número perdido, pedido do titular por suporte). Exige motivo;
 * registra auditoria com o admin; o titular pode vincular de novo pelo painel.
 */
/**
 * Ações que afetam TODOS os clientes (desconectar o número central) ou o acesso de um cliente (revogar vínculo)
 * exigem o papel super_admin. O papel "support" só consulta.
 */
export async function assertSuperAdmin(db: Database, adminId: string): Promise<void> {
  const [row] = await db.asService((q) => q.query<{ role: string }>("select role from platform_admins where user_id = $1", [adminId]));
  if (row?.role !== "super_admin") throw new Error("Ação restrita ao super administrador.");
}

export async function adminRevokeChannel(db: Database, adminId: string, channelId: string, reason: string): Promise<boolean> {
  const why = reason.trim().slice(0, 300);
  if (why.length < 5) throw new Error("Informe o motivo da revogação (mínimo 5 caracteres).");
  await assertSuperAdmin(db, adminId);
  return db.asService(async (q) => {
    const rows = await q.query<{ workspace_id: string }>(
      "update channel_accounts set status = 'revoked', revoked_at = now(), revoked_reason = $2 where id = $1 and status = 'verified' and provider <> 'dashboard' returning workspace_id",
      [channelId, `admin: ${why}`],
    );
    if (!rows.length) return false;
    await q.query(
      "insert into audit_logs (workspace_id, actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, $2, 'admin', 'whatsapp.revoked_by_admin', 'channel_account', $3, $4)",
      [rows[0].workspace_id, adminId, channelId, JSON.stringify({ reason: why })],
    );
    return true;
  });
}

/** Eventos de segurança do canal (sem conteúdo de mensagem; telefones mascarados). */
export async function whatsappSecurityEvents(db: Database, limit = 50) {
  return db.asService(async (q) => {
    const audits = await q.query<{ action: string; actor_type: string; created_at: Date; resource_type: string | null }>(
      `select action, actor_type, created_at, resource_type from audit_logs
       where action like 'whatsapp.%' or action like 'ai.approval%' or (action = 'admin.view' and resource_id like 'whatsapp%')
       order by created_at desc limit $1`,
      [Math.min(limit, 200)],
    );
    const attempts = await q.query<{ address: string; success: boolean; created_at: Date }>(
      "select address, success, created_at from channel_link_attempts order by created_at desc limit $1",
      [Math.min(limit, 200)],
    );
    return {
      audits,
      linkAttempts: attempts.map((a) => ({ phoneMasked: maskPhone(a.address), success: a.success, createdAt: a.created_at })),
    };
  });
}
