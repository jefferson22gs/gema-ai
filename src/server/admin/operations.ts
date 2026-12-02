import type { Database } from "@/lib/db/types";
import { maskPii } from "@/lib/utils";
import { DomainError } from "@/server/context";
import { assertAdminPermission, type AdminRole } from "./permissions";

/* ------------------------------------------------------------------ Assinaturas */

export const SUB_TABS = ["ativas", "testes", "pagamentos", "inadimplencia", "cortesias", "cancelamentos"] as const;
export type SubTab = (typeof SUB_TABS)[number];

export async function subscriptionsView(db: Database, tab: SubTab) {
  return db.asService(async (q) => {
    const [sum] = await q.query<{ active: number; trialing: number; past_due: number; cancelled: number; comp: number; mrr: number }>(
      `select count(*) filter (where s.status = 'active')::int as active, count(*) filter (where s.status = 'trialing')::int as trialing,
         count(*) filter (where s.status = 'past_due')::int as past_due, count(*) filter (where s.status = 'cancelled')::int as cancelled,
         count(*) filter (where s.comp_until > now())::int as comp,
         coalesce(sum(p.price_cents) filter (where s.status = 'active'), 0)::bigint as mrr
       from subscriptions s join plans p on p.id = s.plan_id`,
    );
    if (tab === "pagamentos") {
      const rows = await q.query<{ workspace_id: string; status: string; amount_cents: number; due_date: string; method: string; created_at: Date; owner: string | null; user_id: string | null }>(
        `select o.workspace_id, o.status, o.amount_cents, o.due_date::text, o.method, o.created_at, pr.email as owner, w.created_by as user_id
         from payment_operations o join workspaces w on w.id = o.workspace_id left join profiles pr on pr.id = w.created_by
         where o.kind in ('subscription', 'change_plan') order by o.created_at desc limit 200`,
      );
      return { summary: sum, payments: rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), owner: maskPii(r.owner) })), subs: [] };
    }
    const where: Record<Exclude<SubTab, "pagamentos">, string> = {
      ativas: "s.status = 'active'", testes: "s.status = 'trialing'", inadimplencia: "s.status = 'past_due'",
      cortesias: "s.comp_until > now()", cancelamentos: "s.status = 'cancelled'",
    };
    const subs = await q.query<{ user_id: string; name: string | null; email: string | null; status: string; plan_id: string; trial_ends_at: Date | null; current_period_end: Date | null; grace_until: Date | null; comp_until: Date | null; created_at: Date }>(
      `select w.created_by as user_id, pr.full_name as name, pr.email, s.status, s.plan_id, s.trial_ends_at, s.current_period_end, s.grace_until, s.comp_until, s.created_at
       from subscriptions s join workspaces w on w.id = s.workspace_id left join profiles pr on pr.id = w.created_by
       where ${where[tab as Exclude<SubTab, "pagamentos">]} and w.deleted_at is null order by s.updated_at desc limit 200`,
    );
    return { summary: { ...sum, mrr: Number(sum.mrr) }, payments: [], subs: subs.map((s) => ({ ...s, email: maskPii(s.email) })) };
  });
}

/* ------------------------------------------------------------------ Preço versionado */

/**
 * Agenda nova versão de preço do plano único. Vale só para NOVAS assinaturas a partir da vigência; contratos
 * existentes não mudam e nada é cobrado retroativamente. Exige `billing.manage`, confirmação e motivo.
 */
export async function schedulePriceChange(db: Database, adminId: string, input: { planId: string; priceCents: number; effectiveFrom: Date; note: string }, now = new Date()) {
  await assertAdminPermission(db, adminId, "billing.manage");
  if (!Number.isInteger(input.priceCents) || input.priceCents < 100 || input.priceCents > 100_000) throw new DomainError("invalid", "Preço entre R$ 1,00 e R$ 1.000,00.");
  if (input.note.trim().length < 10) throw new DomainError("invalid", "Explique o motivo da mudança (mín. 10 caracteres).");
  if (input.effectiveFrom.getTime() < now.getTime() - 60_000) throw new DomainError("invalid", "A vigência não pode ser no passado.");
  return db.asService(async (q) => {
    const [plan] = await q.query<{ price_cents: number }>("select price_cents from plans where id = $1 and is_public and active", [input.planId]);
    if (!plan) throw new DomainError("not_found", "Plano público não encontrado.");
    const [v] = await q.query<{ id: number }>(
      "insert into plan_price_versions (plan_id, price_cents, effective_from, note, created_by) values ($1, $2, $3, $4, $5) returning id",
      [input.planId, input.priceCents, input.effectiveFrom, input.note.trim().slice(0, 300), adminId],
    );
    // Vigência imediata: atualiza o preço exibido e cobrado de NOVAS assinaturas agora; futura: aplicada pelo job de preços.
    if (input.effectiveFrom.getTime() <= now.getTime()) await q.query("update plans set price_cents = $2 where id = $1", [input.planId, input.priceCents]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.plan.price_scheduled', 'plan', $2, $3)",
      [adminId, input.planId, JSON.stringify({ before: Number(plan.price_cents), after: input.priceCents, effectiveFrom: input.effectiveFrom, versionId: v.id })]);
    return v.id;
  });
}

/** Aplica versões de preço cuja vigência chegou (idempotente; chamado pelo cron de automações). */
export async function applyDuePriceVersions(db: Database, now = new Date()): Promise<number> {
  return db.asService(async (q) => {
    const due = await q.query<{ plan_id: string; price_cents: number }>(
      `select distinct on (plan_id) plan_id, price_cents from plan_price_versions where effective_from <= $1 order by plan_id, effective_from desc, id desc`, [now],
    );
    let n = 0;
    for (const d of due) n += (await q.query("update plans set price_cents = $2 where id = $1 and price_cents <> $2 returning 1", [d.plan_id, d.price_cents])).length;
    return n;
  });
}

export async function priceImpact(db: Database, planId: string, newPriceCents: number) {
  return db.asService(async (q) => {
    const [r] = await q.query<{ active: number; trialing: number; price: number }>(
      `select count(*) filter (where s.status = 'active')::int as active, count(*) filter (where s.status = 'trialing')::int as trialing, max(p.price_cents)::int as price
       from plans p left join subscriptions s on s.plan_id = p.id where p.id = $1`, [planId],
    );
    return {
      currentPriceCents: r.price, newPriceCents, activeUnchanged: r.active, trialingAffected: r.trialing,
      note: "Assinantes ativos mantêm o preço contratado. Contas em teste contratam pelo preço vigente no dia da contratação.",
    };
  });
}

export async function priceHistory(db: Database) {
  return db.asService((q) => q.query<{ id: number; plan_id: string; price_cents: number; effective_from: Date; note: string | null; created_at: Date }>(
    "select id, plan_id, price_cents, effective_from, note, created_at from plan_price_versions order by created_at desc limit 50",
  ));
}

/* ------------------------------------------------------------------ Equipe administrativa */

export async function listAdmins(db: Database) {
  return db.asService((q) => q.query<{ user_id: string; role: AdminRole; status: string; created_at: Date; name: string | null; email: string | null }>(
    `select a.user_id, a.role, a.status, a.created_at, p.full_name as name, p.email from platform_admins a left join profiles p on p.id = a.user_id order by a.created_at`,
  ));
}

const ROLES: AdminRole[] = ["super_admin", "admin", "finance", "support", "marketing", "technical", "auditor"];

/** Adiciona/ajusta/suspende administrador. Só Owner (team.manage). O banco impede ficar sem Owner ativo. */
export async function upsertAdmin(db: Database, actorId: string, input: { email: string; role: AdminRole; status: "active" | "suspended" }) {
  await assertAdminPermission(db, actorId, "team.manage");
  if (!ROLES.includes(input.role)) throw new DomainError("invalid", "Papel inválido.");
  const email = input.email.trim().toLowerCase();
  return db.asService(async (q) => {
    const [u] = await q.query<{ id: string }>("select id from profiles where lower(email) = $1", [email]);
    if (!u) throw new DomainError("not_found", "Não existe conta com este e-mail. A pessoa precisa se cadastrar primeiro.");
    if (u.id === actorId && (input.role !== "super_admin" || input.status !== "active")) {
      const [{ n }] = await q.query<{ n: number }>("select count(*)::int as n from platform_admins where role = 'super_admin' and status = 'active' and user_id <> $1", [actorId]);
      if (n === 0) throw new DomainError("conflict", "Você é o único Owner: não pode se rebaixar nem se suspender.");
    }
    try {
      await q.query(
        `insert into platform_admins (user_id, role, status, invited_by, updated_at) values ($1, $2, $3, $4, now())
         on conflict (user_id) do update set role = excluded.role, status = excluded.status, updated_at = now()`,
        [u.id, input.role, input.status, actorId],
      );
    } catch (e) {
      if (String((e as Error).message).includes("último Owner")) throw new DomainError("conflict", "O último Owner não pode ser rebaixado ou suspenso.");
      throw e;
    }
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.team.upsert', 'admin', $2, $3)",
      [actorId, u.id, JSON.stringify({ role: input.role, status: input.status })]);
    return u.id;
  });
}

export async function removeAdmin(db: Database, actorId: string, userId: string) {
  await assertAdminPermission(db, actorId, "team.manage");
  if (userId === actorId) throw new DomainError("conflict", "Você não pode remover o seu próprio acesso.");
  return db.asService(async (q) => {
    try {
      const rows = await q.query("delete from platform_admins where user_id = $1 returning 1", [userId]);
      if (!rows.length) throw new DomainError("not_found", "Administrador não encontrado.");
    } catch (e) {
      if (String((e as Error).message).includes("último Owner")) throw new DomainError("conflict", "O último Owner não pode ser removido.");
      throw e;
    }
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'admin.team.removed', 'admin', $2)", [actorId, userId]);
  });
}

export async function setAdminMfaPolicy(db: Database, actorId: string, enabled: boolean, actorHasMfa: boolean) {
  await assertAdminPermission(db, actorId, "team.manage");
  if (enabled && !actorHasMfa) throw new DomainError("conflict", "Cadastre e confirme o seu código de 2 fatores antes de exigir para todos (senão você perde o acesso).");
  await db.asService(async (q) => {
    await q.query("update feature_flags set enabled = $1, updated_at = now() where key = 'admin.require_mfa'", [enabled]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.mfa_policy', 'flag', 'admin.require_mfa', $2)", [actorId, JSON.stringify({ enabled })]);
  });
}

/* ------------------------------------------------------------------ Open Finance (metadados) */

export async function openFinanceOverview(db: Database) {
  return db.asService(async (q) => {
    const byStatus = await q.query<{ status: string; n: number }>("select status, count(*)::int as n from bank_connections group by status order by n desc");
    const institutions = await q.query<{ institution_name: string; n: number; errors: number; last_sync: Date | null }>(
      `select institution_name, count(*)::int as n, count(*) filter (where status in ('error', 'consent_expired'))::int as errors, max(last_synced_at) as last_sync
       from bank_connections group by institution_name order by n desc limit 15`,
    );
    const [w] = await q.query<{ total: number; rejected: number; failed: number; last_at: Date | null }>(
      `select count(*)::int as total, count(*) filter (where not signature_valid)::int as rejected, count(*) filter (where status = 'failed')::int as failed, max(received_at) as last_at
       from provider_webhook_events where provider = 'pluggy' and received_at > now() - interval '7 days'`,
    );
    const [c] = await q.query<{ expiring: number; sandbox: number }>(
      "select count(*) filter (where consent_expires_at < now() + interval '15 days' and revoked_at is null)::int as expiring, count(*) filter (where is_sandbox)::int as sandbox from bank_connections",
    );
    return { byStatus, institutions, webhooks: w, consentsExpiring: c.expiring, sandboxConnections: c.sandbox };
  });
}

/* ------------------------------------------------------------------ Suporte */

export const CASE_STATUS = ["new", "open", "in_progress", "waiting_customer", "waiting_tech", "resolved", "closed"] as const;
export const CASE_PRIORITY = ["low", "normal", "high", "urgent"] as const;

export async function listCases(db: Database, opts: { status?: string; priority?: string }) {
  return db.asService(async (q) => {
    const rows = await q.query<{ id: string; subject: string; status: string; priority: string; category: string | null; created_at: Date; due_at: Date | null; assignee: string | null; opener: string | null; opener_id: string; access_until: Date | null }>(
      `select c.id, c.subject, c.status, c.priority, c.category, c.created_at, c.due_at, a.full_name as assignee, o.email as opener, c.opened_by as opener_id, c.data_access_granted_until as access_until
       from support_cases c left join profiles a on a.id = c.assignee_id left join profiles o on o.id = c.opened_by
       where ($1 = '' or c.status = $1) and ($2 = '' or c.priority = $2)
       order by case c.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, c.created_at desc limit 200`,
      [opts.status ?? "", opts.priority ?? ""],
    );
    const [k] = await q.query<{ open: number; urgent: number; overdue: number; resolved7d: number }>(
      `select count(*) filter (where status not in ('resolved', 'closed'))::int as open,
         count(*) filter (where priority = 'urgent' and status not in ('resolved', 'closed'))::int as urgent,
         count(*) filter (where due_at < now() and status not in ('resolved', 'closed'))::int as overdue,
         count(*) filter (where status = 'resolved' and updated_at > now() - interval '7 days')::int as resolved7d from support_cases`,
    );
    return { rows: rows.map((r) => ({ ...r, opener: maskPii(r.opener) })), kpis: k };
  });
}

/** Detalhe do chamado: assunto e corpo abertos pelo próprio cliente (finalidade de suporte) + notas internas. */
export async function getCase(db: Database, id: string) {
  return db.asService(async (q) => {
    const [c] = await q.query<{ id: string; subject: string; body: string; status: string; priority: string; category: string | null; due_at: Date | null; assignee_id: string | null; opened_by: string; created_at: Date; access_until: Date | null }>(
      "select id, subject, body, status, priority, category, due_at, assignee_id, opened_by, created_at, data_access_granted_until as access_until from support_cases where id = $1", [id],
    );
    if (!c) throw new DomainError("not_found", "Chamado não encontrado.");
    const notes = await q.query<{ body: string; created_at: Date; author: string | null }>(
      "select n.body, n.created_at, p.full_name as author from support_case_notes n left join profiles p on p.id = n.author_id where n.case_id = $1 order by n.created_at", [id],
    );
    return { ...c, notes };
  });
}

export async function updateCase(db: Database, actorId: string, input: { id: string; status?: string; priority?: string; category?: string | null; dueAt?: Date | null; assignToMe?: boolean; note?: string }) {
  await assertAdminPermission(db, actorId, "support.manage");
  if (input.status && !(CASE_STATUS as readonly string[]).includes(input.status)) throw new DomainError("invalid", "Status inválido.");
  if (input.priority && !(CASE_PRIORITY as readonly string[]).includes(input.priority)) throw new DomainError("invalid", "Prioridade inválida.");
  await db.asService(async (q) => {
    const rows = await q.query(
      `update support_cases set status = coalesce($2, status), priority = coalesce($3, priority), category = coalesce($4, category),
         due_at = case when $5::boolean then $6::timestamptz else due_at end, assignee_id = case when $7::boolean then $8::uuid else assignee_id end, updated_at = now()
       where id = $1 returning 1`,
      [input.id, input.status ?? null, input.priority ?? null, input.category ?? null, input.dueAt !== undefined, input.dueAt ?? null, input.assignToMe === true, actorId],
    );
    if (!rows.length) throw new DomainError("not_found", "Chamado não encontrado.");
    const note = input.note?.trim();
    if (note) await q.query("insert into support_case_notes (case_id, author_id, body) values ($1, $2, $3)", [input.id, actorId, note.slice(0, 4000)]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.support.updated', 'support_case', $2, $3)",
      [actorId, input.id, JSON.stringify({ status: input.status, priority: input.priority, note: note ? true : undefined })]);
  });
}

export async function quickReplies(db: Database) {
  return db.asService((q) => q.query<{ id: string; title: string; body: string }>("select id, title, body from support_quick_replies order by title"));
}

export async function saveQuickReply(db: Database, actorId: string, title: string, body: string) {
  await assertAdminPermission(db, actorId, "support.manage");
  if (title.trim().length < 2 || body.trim().length < 2) throw new DomainError("invalid", "Título e texto obrigatórios.");
  await db.asService((q) => q.query("insert into support_quick_replies (title, body, created_by) values ($1, $2, $3)", [title.trim().slice(0, 60), body.trim().slice(0, 2000), actorId]));
}
