import type { Database, Queryable } from "@/lib/db/types";
import { maskPii } from "@/lib/utils";
import { DomainError } from "@/server/context";
import { assertAdminPermission } from "./permissions";

/**
 * Gestão 360° de clientes (V7 §8). Somente metadados administrativos: nunca lê finanças, documentos, contatos,
 * memórias ou conversas dos assinantes. E-mail e telefone saem mascarados. Toda ação é auditada com justificativa.
 */
export const CLIENT_FILTERS = ["todos", "ativos", "teste", "inadimplentes", "cancelados", "suspensos", "cortesia", "sem_whatsapp", "inativos", "recentes"] as const;
export type ClientFilter = (typeof CLIENT_FILTERS)[number];

export interface ClientRow {
  userId: string;
  name: string;
  emailMasked: string;
  phoneMasked: string | null;
  createdAt: Date;
  workspaces: number;
  status: string;
  trialEndsAt: Date | null;
  compUntil: Date | null;
  suspended: boolean;
  lastActivityAt: Date | null;
  aiCalls30d: number;
  whatsappLinked: boolean;
}

export function maskPhone(e164: string | null): string | null {
  if (!e164) return null;
  const d = e164.replace(/\D/g, "");
  return d.length < 8 ? "••••" : `+${d.slice(0, 4)} •••• ${d.slice(-4)}`;
}

/** Situação comercial da conta a partir do workspace pessoal (onde fica a assinatura do titular). */
export function accountStatus(r: { sub_status: string | null; comp_until: Date | null; suspended: boolean; trial_ends_at: Date | null }, now = new Date()): string {
  if (r.suspended) return "suspenso";
  if (r.comp_until && new Date(r.comp_until) > now) return "cortesia";
  if (r.sub_status === "active") return "ativo";
  if (r.sub_status === "past_due") return "inadimplente";
  if (r.sub_status === "cancelled") return "cancelado";
  if (r.sub_status === "trialing") return r.trial_ends_at && new Date(r.trial_ends_at) <= now ? "teste_expirado" : "teste";
  return "sem_assinatura";
}

const FILTER_SQL: Record<ClientFilter, string> = {
  todos: "true",
  ativos: "s.status = 'active' and w.admin_suspended_at is null",
  teste: "s.status = 'trialing'",
  inadimplentes: "s.status = 'past_due'",
  cancelados: "s.status = 'cancelled'",
  suspensos: "w.admin_suspended_at is not null",
  cortesia: "s.comp_until > now()",
  sem_whatsapp: "not exists (select 1 from channel_accounts a where a.user_id = p.id and a.status = 'verified' and a.provider <> 'dashboard')",
  inativos: "coalesce((select max(created_at) from ai_usage u where u.user_id = p.id), p.created_at) < now() - interval '30 days'",
  recentes: "p.created_at > now() - interval '7 days'",
};

const SORTS = { recentes: "p.created_at desc", antigos: "p.created_at asc", nome: "lower(coalesce(p.full_name, p.email)) asc" } as const;
export type ClientSort = keyof typeof SORTS;

export async function listClientAccounts(
  db: Database,
  opts: { filter?: ClientFilter; search?: string; sort?: ClientSort; page?: number; pageSize?: number } = {},
): Promise<{ rows: ClientRow[]; total: number; page: number; pageSize: number }> {
  const filter = CLIENT_FILTERS.includes(opts.filter as ClientFilter) ? (opts.filter as ClientFilter) : "todos";
  const sort = (opts.sort && opts.sort in SORTS ? opts.sort : "recentes") as ClientSort;
  const pageSize = Math.min(Math.max(opts.pageSize ?? 25, 5), 100);
  const page = Math.max(opts.page ?? 1, 1);
  const search = (opts.search ?? "").trim().slice(0, 80);
  return db.asService(async (q) => {
    const where = `${FILTER_SQL[filter]} and ($1 = '' or p.full_name ilike '%' || $1 || '%' or p.email ilike '%' || $1 || '%')`;
    const base = `from profiles p
      left join lateral (select w.* from workspaces w where w.created_by = p.id and w.kind = 'personal' and w.deleted_at is null order by w.created_at limit 1) w on true
      left join subscriptions s on s.workspace_id = w.id
      where ${where}`;
    const [{ n }] = await q.query<{ n: number }>(`select count(*)::int as n ${base}`, [search]);
    const rows = await q.query<{
      id: string; full_name: string | null; email: string | null; phone_e164: string | null; created_at: Date; sub_status: string | null;
      trial_ends_at: Date | null; comp_until: Date | null; suspended: boolean; ws_count: number; last_activity: Date | null; ai_calls: number; wa: boolean;
    }>(
      `select p.id, p.full_name, p.email, p.phone_e164, p.created_at, s.status as sub_status, s.trial_ends_at, s.comp_until,
         (w.admin_suspended_at is not null) as suspended,
         (select count(*)::int from workspace_members m where m.user_id = p.id) as ws_count,
         greatest((select max(created_at) from ai_usage u where u.user_id = p.id), (select max(last_inbound_at) from channel_accounts a where a.user_id = p.id)) as last_activity,
         (select count(*)::int from ai_usage u where u.user_id = p.id and u.created_at > now() - interval '30 days') as ai_calls,
         exists (select 1 from channel_accounts a where a.user_id = p.id and a.status = 'verified' and a.provider <> 'dashboard') as wa
       ${base} order by ${SORTS[sort]} limit $2 offset $3`,
      [search, pageSize, (page - 1) * pageSize],
    );
    return {
      total: n, page, pageSize,
      rows: rows.map((r) => ({
        userId: r.id, name: r.full_name ?? "Sem nome", emailMasked: maskPii(r.email), phoneMasked: maskPhone(r.phone_e164),
        createdAt: r.created_at, workspaces: r.ws_count, status: accountStatus(r), trialEndsAt: r.trial_ends_at, compUntil: r.comp_until,
        suspended: r.suspended, lastActivityAt: r.last_activity, aiCalls30d: r.ai_calls, whatsappLinked: r.wa,
      })),
    };
  });
}

export interface ClientProfile {
  userId: string;
  name: string;
  emailMasked: string;
  phoneMasked: string | null;
  createdAt: Date;
  personalWorkspaceId: string | null;
  status: string;
  subscription: { planId: string; status: string; trialEndsAt: Date | null; currentPeriodEnd: Date | null; compUntil: Date | null; compReason: string | null } | null;
  suspendedReason: string | null;
  workspaces: { id: string; name: string; kind: string; role: string; members: number }[];
  usage: { aiCalls30d: number; aiCostUsd30d: number; whatsappMessages30d: number; storageMb: number; bankConnections: number; automations: number };
  integrations: { provider: string; status: string }[];
  payments: { status: string; amountCents: number; dueDate: string; createdAt: Date }[];
  supportCases: { id: string; subject: string; status: string; priority: string; createdAt: Date }[];
  adminAudit: { action: string; createdAt: Date; reason: string | null }[];
}

export async function getClientProfile(db: Database, userId: string): Promise<ClientProfile> {
  return db.asService(async (q) => {
    const [p] = await q.query<{ id: string; full_name: string | null; email: string | null; phone_e164: string | null; created_at: Date }>(
      "select id, full_name, email, phone_e164, created_at from profiles where id = $1", [userId],
    );
    if (!p) throw new DomainError("not_found", "Cliente não encontrado.");
    const ws = await personalWorkspace(q, userId);
    const [sub] = ws ? await q.query<{ plan_id: string; status: string; trial_ends_at: Date | null; current_period_end: Date | null; comp_until: Date | null; comp_reason: string | null }>(
      "select plan_id, status, trial_ends_at, current_period_end, comp_until, comp_reason from subscriptions where workspace_id = $1", [ws.id],
    ) : [];
    const workspaces = await q.query<{ id: string; name: string; kind: string; role: string; members: number }>(
      `select w.id, w.name, w.kind, m.role, (select count(*)::int from workspace_members x where x.workspace_id = w.id) as members
       from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = $1 and w.deleted_at is null order by w.created_at`, [userId],
    );
    const wsIds = workspaces.map((w) => w.id);
    const [u] = await q.query<{ ai: number; cost: number; wa: number; storage: number; banks: number; autos: number }>(
      `select (select count(*)::int from ai_usage where user_id = $1 and created_at > now() - interval '30 days') as ai,
         (select coalesce(sum(estimated_cost_usd), 0)::float8 from ai_usage where user_id = $1 and created_at > now() - interval '30 days') as cost,
         (select count(*)::int from messages m join conversations c on c.id = m.conversation_id where c.owner_id = $1 and c.channel = 'whatsapp' and m.created_at > now() - interval '30 days') as wa,
         (select coalesce(sum(size_bytes), 0)::float8 / 1048576 from documents where workspace_id = any($2::uuid[]) and deleted_at is null) as storage,
         (select count(*)::int from bank_connections where owner_id = $1 and revoked_at is null) as banks,
         (select count(*)::int from automation_rules where workspace_id = any($2::uuid[])) as autos`,
      [userId, wsIds],
    );
    const integrations = await q.query<{ provider: string; status: string }>(
      `select provider, status from channel_accounts where user_id = $1 and provider <> 'dashboard'
       union all select 'open_finance:' || institution_name, status from bank_connections where owner_id = $1`, [userId],
    );
    const payments = ws ? await q.query<{ status: string; amount_cents: number; due_date: string; created_at: Date }>(
      "select status, amount_cents, due_date::text, created_at from payment_operations where workspace_id = $1 and kind in ('subscription', 'change_plan') order by created_at desc limit 20", [ws.id],
    ) : [];
    const cases = await q.query<{ id: string; subject: string; status: string; priority: string; created_at: Date }>(
      "select id, subject, status, priority, created_at from support_cases where opened_by = $1 order by created_at desc limit 20", [userId],
    );
    const audit = await q.query<{ action: string; created_at: Date; reason: string | null }>(
      `select action, created_at, metadata ->> 'reason' as reason from audit_logs
       where actor_type = 'admin' and resource_type = 'client' and resource_id = $1 order by created_at desc limit 50`, [userId],
    );
    const status = accountStatus({ sub_status: sub?.status ?? null, comp_until: sub?.comp_until ?? null, suspended: Boolean(ws?.admin_suspended_at), trial_ends_at: sub?.trial_ends_at ?? null });
    return {
      userId: p.id, name: p.full_name ?? "Sem nome", emailMasked: maskPii(p.email), phoneMasked: maskPhone(p.phone_e164), createdAt: p.created_at,
      personalWorkspaceId: ws?.id ?? null, status, suspendedReason: ws?.admin_suspended_reason ?? null,
      subscription: sub ? { planId: sub.plan_id, status: sub.status, trialEndsAt: sub.trial_ends_at, currentPeriodEnd: sub.current_period_end, compUntil: sub.comp_until, compReason: sub.comp_reason } : null,
      workspaces,
      usage: { aiCalls30d: u.ai, aiCostUsd30d: Math.round(u.cost * 10000) / 10000, whatsappMessages30d: u.wa, storageMb: Math.round(u.storage * 10) / 10, bankConnections: u.banks, automations: u.autos },
      integrations,
      payments: payments.map((x) => ({ status: x.status, amountCents: Number(x.amount_cents), dueDate: x.due_date, createdAt: x.created_at })),
      supportCases: cases.map((c) => ({ id: c.id, subject: c.subject, status: c.status, priority: c.priority, createdAt: c.created_at })),
      adminAudit: audit.map((a) => ({ action: a.action, createdAt: a.created_at, reason: a.reason })),
    };
  });
}

async function personalWorkspace(q: Queryable, userId: string) {
  const [w] = await q.query<{ id: string; admin_suspended_at: Date | null; admin_suspended_reason: string | null }>(
    "select id, admin_suspended_at, admin_suspended_reason from workspaces where created_by = $1 and kind = 'personal' and deleted_at is null order by created_at limit 1",
    [userId],
  );
  return w ?? null;
}

export const CLIENT_ACTIONS = ["extend_trial", "grant_comp", "revoke_comp", "suspend", "reactivate", "revoke_sessions"] as const;
export type ClientAction = (typeof CLIENT_ACTIONS)[number];

export interface ClientActionInput {
  action: ClientAction;
  userId: string;
  reason: string;
  days?: number;
}

/**
 * Ações administrativas sobre a conta (workspace pessoal do titular). Exigem `clients.manage`, motivo (mín. 10 caracteres)
 * e ficam na auditoria com o administrador. Nenhuma gera cobrança. Revogar sessões é feito pelo chamador (Supabase Admin API).
 */
export async function applyClientAction(db: Database, adminId: string, input: ClientActionInput, now = new Date()): Promise<string> {
  await assertAdminPermission(db, adminId, "clients.manage");
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 10) throw new DomainError("invalid", "Informe a justificativa (mínimo de 10 caracteres).");
  if (!CLIENT_ACTIONS.includes(input.action)) throw new DomainError("invalid", "Ação desconhecida.");
  return db.asService(async (q) => {
    const ws = await personalWorkspace(q, input.userId);
    if (!ws) throw new DomainError("not_found", "Conta sem workspace pessoal.");
    const days = Math.trunc(input.days ?? 0);
    let summary: string;
    switch (input.action) {
      case "extend_trial": {
        if (days < 1 || days > 90) throw new DomainError("invalid", "Extensão de teste entre 1 e 90 dias.");
        const rows = await q.query<{ trial_ends_at: Date }>(
          `update subscriptions set trial_ends_at = greatest(coalesce(trial_ends_at, $2::timestamptz), $2::timestamptz) + make_interval(days => $3), updated_at = now()
           where workspace_id = $1 and status = 'trialing' returning trial_ends_at`,
          [ws.id, now, days],
        );
        if (!rows.length) throw new DomainError("conflict", "Só é possível estender o teste de quem está em período de teste.");
        summary = `Teste estendido por ${days} dia(s).`;
        break;
      }
      case "grant_comp": {
        if (days < 1 || days > 365) throw new DomainError("invalid", "Cortesia entre 1 e 365 dias.");
        const rows = await q.query(
          `update subscriptions set comp_until = greatest(coalesce(comp_until, $2::timestamptz), $2::timestamptz) + make_interval(days => $3),
             comp_reason = $4, comp_granted_by = $5, updated_at = now() where workspace_id = $1 returning 1`,
          [ws.id, now, days, reason, adminId],
        );
        if (!rows.length) throw new DomainError("not_found", "Conta sem assinatura.");
        summary = `Cortesia de ${days} dia(s) concedida.`;
        break;
      }
      case "revoke_comp": {
        const rows = await q.query("update subscriptions set comp_until = null, comp_reason = null, comp_granted_by = null, updated_at = now() where workspace_id = $1 and comp_until is not null returning 1", [ws.id]);
        if (!rows.length) throw new DomainError("conflict", "Esta conta não tem cortesia ativa.");
        summary = "Cortesia revogada.";
        break;
      }
      case "suspend": {
        const rows = await q.query("update workspaces set admin_suspended_at = $2, admin_suspended_reason = $3 where id = $1 and admin_suspended_at is null returning 1", [ws.id, now, reason]);
        if (!rows.length) throw new DomainError("conflict", "Conta já está suspensa.");
        summary = "Conta suspensa: recursos da assinatura bloqueados; o titular continua acessando os próprios dados.";
        break;
      }
      case "reactivate": {
        const rows = await q.query("update workspaces set admin_suspended_at = null, admin_suspended_reason = null where id = $1 and admin_suspended_at is not null returning 1", [ws.id]);
        if (!rows.length) throw new DomainError("conflict", "Conta não está suspensa.");
        summary = "Conta reativada.";
        break;
      }
      case "revoke_sessions":
        summary = "Sessões revogadas.";
        break;
    }
    await q.query(
      "insert into audit_logs (workspace_id, actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, $2, 'admin', $3, 'client', $4, $5)",
      [ws.id, adminId, `admin.client.${input.action}`, input.userId, JSON.stringify({ reason, days: days || undefined })],
    );
    return summary;
  });
}
