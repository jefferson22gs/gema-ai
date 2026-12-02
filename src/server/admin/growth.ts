import type { Database, Queryable } from "@/lib/db/types";
import { DomainError } from "@/server/context";
import { assertAdminPermission } from "./permissions";

/**
 * Crescimento (V7 §19): funil por contagem agregada anônima, campanhas com UTM, afiliados com comissão calculada e
 * pagamento SÓ após aprovação manual (nunca automático). Nenhuma métrica é inventada: sem evento, sem número.
 */
export const SITE_EVENTS = ["page_view", "cta_click", "demo_view", "signup_started", "signup_completed"] as const;
export type SiteEvent = (typeof SITE_EVENTS)[number];

/** Incremento anônimo (sem IP, cookie ou identificador). Caminho normalizado e limitado. */
export async function countSiteEvent(q: Queryable, event: SiteEvent, path: string, now = new Date()) {
  if (!SITE_EVENTS.includes(event)) return;
  const clean = (path.split("?")[0] || "/").replace(/[^a-z0-9/_-]/gi, "").slice(0, 120) || "/";
  await q.query(
    `insert into site_event_counts (day, event, path, count) values ($1::date, $2, $3, 1)
     on conflict (day, event, path) do update set count = site_event_counts.count + 1`,
    [now.toISOString().slice(0, 10), event, clean],
  );
}

const UTM = /^[a-z0-9_.-]{1,80}$/i;
/** Atribuição gravada uma vez no cadastro (cookie de primeira parte com UTM/ref). Valores inválidos são descartados. */
export async function recordSignupAttribution(q: Queryable, userId: string, raw: Record<string, string | undefined>) {
  const v = (k: string, max: number) => { const x = raw[k]?.trim(); return x && UTM.test(x) ? x.slice(0, max).toLowerCase() : null; };
  const ref = raw.ref?.trim().toUpperCase();
  const refCode = ref && /^[A-Z0-9_-]{3,32}$/.test(ref) ? ref : null;
  const landing = raw.landing?.startsWith("/") ? raw.landing.slice(0, 200) : null;
  if (!v("utm_source", 60) && !refCode && !v("utm_campaign", 80)) return;
  await q.query(
    `insert into signup_attributions (user_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ref_code, landing_path)
     values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (user_id) do nothing`,
    [userId, v("utm_source", 60), v("utm_medium", 60), v("utm_campaign", 80), v("utm_content", 80), v("utm_term", 80), refCode, landing],
  );
  if (refCode) {
    await q.query(
      `insert into referrals (affiliate_id, user_id, workspace_id, status)
       select a.id, $1, (select id from workspaces where created_by = $1 and kind = 'personal' order by created_at limit 1), 'signed_up'
       from affiliates a where a.code = $2 and a.status = 'active'
         and not exists (select 1 from profiles p where p.id = $1 and lower(p.email) = lower(coalesce(a.email, '')))
       on conflict (user_id) do nothing`,
      [userId, refCode],
    );
  }
}

export async function funnel(db: Database, days = 30) {
  return db.asService(async (q) => {
    const ev = await q.query<{ event: SiteEvent; n: number }>(
      "select event, sum(count)::int as n from site_event_counts where day > current_date - $1::int group by event", [days],
    );
    const [r] = await q.query<{ trials: number; paid: number; cancelled: number; signups: number }>(
      `select (select count(*) from subscriptions where status = 'trialing' and created_at > now() - make_interval(days => $1))::int as trials,
         (select count(distinct workspace_id) from payment_operations where kind = 'subscription' and status = 'paid' and created_at > now() - make_interval(days => $1))::int as paid,
         (select count(*) from billing_events where event_type ilike '%cancel%' and created_at > now() - make_interval(days => $1))::int as cancelled,
         (select count(*) from profiles where created_at > now() - make_interval(days => $1))::int as signups`,
      [days],
    );
    const e = Object.fromEntries(ev.map((x) => [x.event, x.n])) as Partial<Record<SiteEvent, number>>;
    return [
      { step: "Visitas", n: e.page_view ?? null },
      { step: "Cliques nos CTAs", n: e.cta_click ?? null },
      { step: "Demonstrações", n: e.demo_view ?? null },
      { step: "Cadastros iniciados", n: e.signup_started ?? null },
      { step: "Cadastros concluídos", n: r.signups },
      { step: "Testes iniciados", n: r.trials },
      { step: "Assinaturas pagas", n: r.paid },
      { step: "Cancelamentos", n: r.cancelled },
    ];
  });
}

export async function campaigns(db: Database) {
  return db.asService((q) => q.query<{ id: string; name: string; channel: string; utm_source: string | null; utm_campaign: string | null; investment_cents: number; status: string; leads: number; conversions: number }>(
    `select c.id, c.name, c.channel, c.utm_source, c.utm_campaign, c.investment_cents, c.status,
       (select count(*)::int from signup_attributions a where (c.utm_campaign is null or a.utm_campaign = c.utm_campaign) and (c.utm_source is null or a.utm_source = c.utm_source)
          and (c.utm_campaign is not null or c.utm_source is not null)) as leads,
       (select count(distinct o.workspace_id)::int from signup_attributions a join workspaces w on w.created_by = a.user_id and w.kind = 'personal'
          join payment_operations o on o.workspace_id = w.id and o.kind = 'subscription' and o.status = 'paid'
          where (c.utm_campaign is null or a.utm_campaign = c.utm_campaign) and (c.utm_source is null or a.utm_source = c.utm_source)
            and (c.utm_campaign is not null or c.utm_source is not null)) as conversions
     from marketing_campaigns c order by c.created_at desc`,
  ));
}

export async function saveCampaign(db: Database, actorId: string, input: { name: string; channel: string; utmSource: string; utmMedium: string; utmCampaign: string; investmentCents: number; status: string }) {
  await assertAdminPermission(db, actorId, "content.manage");
  const slug = (v: string) => (v.trim() ? (UTM.test(v.trim()) ? v.trim().toLowerCase() : (() => { throw new DomainError("invalid", "UTM: use letras, números, ponto, hífen ou _."); })()) : null);
  if (input.name.trim().length < 2) throw new DomainError("invalid", "Nome obrigatório.");
  if (!["draft", "active", "paused", "ended"].includes(input.status)) throw new DomainError("invalid", "Status inválido.");
  await db.asService(async (q) => {
    await q.query(
      "insert into marketing_campaigns (name, channel, utm_source, utm_medium, utm_campaign, investment_cents, status, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [input.name.trim().slice(0, 80), input.channel.trim().slice(0, 40) || "outro", slug(input.utmSource), slug(input.utmMedium), slug(input.utmCampaign), Math.max(0, Math.trunc(input.investmentCents)), input.status, actorId],
    );
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'admin.campaign.created', 'campaign', $2)", [actorId, input.name.slice(0, 80)]);
  });
}

export async function affiliatesView(db: Database) {
  return db.asService(async (q) => ({
    affiliates: await q.query<{ id: string; name: string; code: string; commission_pct: number; status: string; referrals: number; converted: number; pending_cents: number }>(
      `select a.id, a.name, a.code, a.commission_pct::float8 as commission_pct, a.status,
         (select count(*)::int from referrals r where r.affiliate_id = a.id) as referrals,
         (select count(*)::int from referrals r where r.affiliate_id = a.id and r.status = 'converted') as converted,
         (select coalesce(sum(commission_cents), 0)::bigint from referrals r where r.affiliate_id = a.id and r.payout_status = 'pending_approval') as pending_cents
       from affiliates a order by a.created_at desc`),
    pending: await q.query<{ id: string; affiliate: string; commission_cents: number; created_at: Date }>(
      `select r.id, a.name as affiliate, r.commission_cents, r.created_at from referrals r join affiliates a on a.id = r.affiliate_id
       where r.payout_status = 'pending_approval' order by r.created_at limit 50`),
  }));
}

export async function saveAffiliate(db: Database, actorId: string, input: { name: string; email: string; code: string; commissionPct: number }) {
  await assertAdminPermission(db, actorId, "content.manage");
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new DomainError("invalid", "Código: 3 a 32 letras maiúsculas, números, _ ou -.");
  if (!(input.commissionPct >= 0 && input.commissionPct <= 50)) throw new DomainError("invalid", "Comissão entre 0% e 50%.");
  await db.asService(async (q) => {
    try {
      await q.query("insert into affiliates (name, email, code, commission_pct, created_by) values ($1, $2, $3, $4, $5)",
        [input.name.trim().slice(0, 80), input.email.trim() || null, code, input.commissionPct, actorId]);
    } catch (e) {
      if (String((e as Error).message).includes("duplicate") || String((e as Error).message).includes("unique")) throw new DomainError("conflict", "Já existe um afiliado com este código.");
      throw e;
    }
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'admin.affiliate.created', 'affiliate', $2)", [actorId, code]);
  });
}

/**
 * Converte indicações quando a assinatura indicada é paga e calcula a comissão (1º pagamento × %). Pagamento da
 * comissão fica "pendente de aprovação": só um Owner/financeiro aprova manualmente. Autoindicação (mesmo e-mail) já
 * é barrada no cadastro.
 */
export async function convertReferrals(q: Queryable) {
  await q.query(
    `with first_paid as (
       select distinct on (workspace_id) workspace_id, amount_cents from payment_operations
       where kind = 'subscription' and status = 'paid' order by workspace_id, created_at
     )
     update referrals r set status = 'converted', payout_status = 'pending_approval',
       commission_cents = round(fp.amount_cents * a.commission_pct / 100.0)::bigint
     from affiliates a, first_paid fp
     where a.id = r.affiliate_id and fp.workspace_id = r.workspace_id and r.status in ('signed_up', 'trialing')`,
  );
}

export async function decidePayout(db: Database, actorId: string, referralId: string, approve: boolean) {
  await assertAdminPermission(db, actorId, "billing.manage");
  await db.asService(async (q) => {
    const rows = await q.query(
      "update referrals set payout_status = $2, approved_by = $3, approved_at = now() where id = $1 and payout_status = 'pending_approval' returning 1",
      [referralId, approve ? "approved" : "rejected", actorId],
    );
    if (!rows.length) throw new DomainError("conflict", "Comissão não está pendente.");
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', $2, 'referral', $3)",
      [actorId, approve ? "admin.affiliate.payout_approved" : "admin.affiliate.payout_rejected", referralId]);
  });
}
