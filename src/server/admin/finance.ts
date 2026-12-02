import type { Database } from "@/lib/db/types";
import { DomainError } from "@/server/context";
import { currentRates, monthlyUsage } from "@/server/billing/cost-report";
import { unitEconomics } from "@/server/billing/economics";
import { assertAdminPermission } from "./permissions";

/**
 * Financeiro do NEGÓCIO App Assessor (V7 §10). Nunca mistura dados financeiros dos assinantes: só assinaturas,
 * pagamentos do SaaS e custos da operação. Métricas sem base saem como null ("sem dados").
 */
export interface SaasFinance {
  month: string;
  mrrCents: number;
  arrCents: number;
  receivedCents: number;
  expectedCents: number;
  overdueCents: number;
  refundedCents: number;
  feesCents: number;
  estimatedVariableCents: number;
  billedCents: number;
  manualEstimatedCents: number;
  totalCostCents: number;
  netCents: number;
  contributionMarginPct: number | null;
  arpuCents: number | null;
  churnPct: number | null;
  ltvCents: number | null;
  cacCents: number | null;
  breakEvenSubscribers: number | null;
  costPerSubscriberCents: number | null;
  payingSubscribers: number;
  byProvider: { provider: string; estimatedCents: number; billedCents: number }[];
}

export async function saasFinance(db: Database, now = new Date()): Promise<SaasFinance> {
  const month = now.toISOString().slice(0, 7);
  const monthStart = `${month}-01`;
  const [rates, usage] = await Promise.all([currentRates(db), monthlyUsage(db)]);
  return db.asService(async (q) => {
    const [r] = await q.query<{ mrr: number; paying: number; received: number; expected: number; overdue: number; refunded: number; cancels: number; start_active: number; marketing: number; paid_new: number }>(
      `select (select coalesce(sum(p.price_cents), 0) from subscriptions s join plans p on p.id = s.plan_id where s.status = 'active')::bigint as mrr,
         (select count(*) from subscriptions where status = 'active')::int as paying,
         (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status = 'paid' and created_at >= $1::date)::bigint as received,
         (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status in ('pending', 'queued', 'dispatching') and due_date >= $1::date and due_date < ($1::date + interval '1 month'))::bigint as expected,
         (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status = 'overdue')::bigint as overdue,
         (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status = 'refunded' and created_at >= $1::date)::bigint as refunded,
         (select count(*) from billing_events where event_type ilike '%cancel%' and created_at >= $1::date)::int as cancels,
         (select count(*) from subscriptions where status in ('active', 'cancelled') and created_at < $1::date)::int as start_active,
         (select coalesce(sum(investment_cents), 0) from marketing_campaigns where coalesce(starts_on, created_at::date) < ($1::date + interval '1 month') and coalesce(ends_on, current_date) >= $1::date)::bigint as marketing,
         (select count(distinct workspace_id) from payment_operations where kind = 'subscription' and status = 'paid' and created_at >= $1::date)::int as paid_new`,
      [monthStart],
    );
    const manual = await q.query<{ provider: string; nature: "estimated" | "billed"; cents: number }>(
      `select provider, nature, sum(case when currency = 'USD' then round(amount_cents * fx_rate_cents / 100.0) else amount_cents end)::bigint as cents
       from admin_cost_entries where month = $1::date group by provider, nature`, [monthStart],
    );
    const items = rates ? usage.map((u) => unitEconomics(u, rates)) : [];
    const est = items.reduce((t, i) => ({ ai: t.ai + i.breakdown.ai, email: t.email + i.breakdown.email, whatsapp: t.whatsapp + i.breakdown.whatsapp, banking: t.banking + i.breakdown.banking, storage: t.storage + i.breakdown.storage, fixed: t.fixed + i.breakdown.fixed, payment: t.payment + i.breakdown.payment }),
      { ai: 0, email: 0, whatsapp: 0, banking: 0, storage: 0, fixed: 0, payment: 0 });
    const estMap: Record<string, number> = { Gemini: est.ai, "E-mail": est.email, WhatsApp: est.whatsapp, Pluggy: est.banking, Armazenamento: est.storage, "Infra fixa": est.fixed, Asaas: est.payment };
    const providers = new Map<string, { estimatedCents: number; billedCents: number }>();
    for (const [k, v] of Object.entries(estMap)) providers.set(k, { estimatedCents: v, billedCents: 0 });
    let billed = 0, manualEst = 0;
    for (const m of manual) {
      const p = providers.get(m.provider) ?? { estimatedCents: 0, billedCents: 0 };
      if (m.nature === "billed") { p.billedCents += Number(m.cents); billed += Number(m.cents); } else { p.estimatedCents += Number(m.cents); manualEst += Number(m.cents); }
      providers.set(m.provider, p);
    }
    // Custo de cada provedor: faturado substitui o estimado quando houver.
    const byProvider = [...providers.entries()].map(([provider, v]) => ({ provider, ...v })).sort((a, b) => (b.billedCents || b.estimatedCents) - (a.billedCents || a.estimatedCents));
    const totalCost = byProvider.reduce((t, p) => t + (p.billedCents > 0 ? p.billedCents : p.estimatedCents), 0);
    const mrr = Number(r.mrr);
    const fees = est.payment;
    const net = Number(r.received) - Number(r.refunded) - totalCost;
    const arpu = r.paying > 0 ? Math.round(mrr / r.paying) : null;
    const churn = r.start_active > 0 ? Math.round((r.cancels / r.start_active) * 1000) / 10 : null;
    const variablePerSub = r.paying > 0 ? Math.round((totalCost - est.fixed) / r.paying) : null;
    const marginPerSub = arpu !== null && variablePerSub !== null ? arpu - variablePerSub : null;
    return {
      month, mrrCents: mrr, arrCents: mrr * 12, receivedCents: Number(r.received), expectedCents: Number(r.expected), overdueCents: Number(r.overdue),
      refundedCents: Number(r.refunded), feesCents: fees, estimatedVariableCents: totalCost - est.fixed, billedCents: billed, manualEstimatedCents: manualEst,
      totalCostCents: totalCost, netCents: net,
      contributionMarginPct: mrr > 0 ? Math.round(((mrr - (totalCost - est.fixed)) / mrr) * 1000) / 10 : null,
      arpuCents: arpu, churnPct: churn,
      ltvCents: arpu !== null && churn ? Math.round((marginPerSub ?? arpu) / (churn / 100)) : null,
      cacCents: r.paid_new > 0 && Number(r.marketing) > 0 ? Math.round(Number(r.marketing) / r.paid_new) : null,
      breakEvenSubscribers: marginPerSub && marginPerSub > 0 ? Math.ceil(est.fixed / marginPerSub) : null,
      costPerSubscriberCents: r.paying > 0 ? Math.round(totalCost / r.paying) : null,
      payingSubscribers: r.paying, byProvider,
    };
  });
}

export const COST_PROVIDERS = ["Gemini", "WhatsApp", "Pluggy", "Supabase", "Vercel", "VM", "Resend", "Brevo", "Asaas", "Armazenamento", "Processamento", "Fiscal", "Suporte", "Marketing", "Outro"] as const;

export async function addCostEntry(db: Database, actorId: string, input: { month: string; provider: string; nature: "estimated" | "billed"; amountCents: number; currency: "BRL" | "USD"; fxRateCents?: number; fxSource?: string; fxDate?: string; note?: string }) {
  await assertAdminPermission(db, actorId, "billing.manage");
  if (!/^\d{4}-\d{2}$/.test(input.month)) throw new DomainError("invalid", "Mês inválido.");
  if (!(COST_PROVIDERS as readonly string[]).includes(input.provider)) throw new DomainError("invalid", "Provedor inválido.");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) throw new DomainError("invalid", "Valor inválido.");
  if (input.currency === "USD" && (!input.fxRateCents || !input.fxSource?.trim() || !input.fxDate)) throw new DomainError("invalid", "Custos em US$ precisam da cotação, da data e da origem do câmbio.");
  await db.asService(async (q) => {
    await q.query(
      `insert into admin_cost_entries (month, provider, nature, amount_cents, currency, fx_rate_cents, fx_source, fx_date, note, created_by)
       values ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [`${input.month}-01`, input.provider, input.nature, input.amountCents, input.currency, input.currency === "USD" ? input.fxRateCents : null,
        input.currency === "USD" ? input.fxSource!.trim().slice(0, 80) : null, input.currency === "USD" ? input.fxDate : null, input.note?.trim().slice(0, 300) || null, actorId],
    );
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.cost.added', 'cost', $2, $3)",
      [actorId, input.provider, JSON.stringify({ month: input.month, nature: input.nature, amountCents: input.amountCents, currency: input.currency })]);
  });
}

export async function costEntries(db: Database, month: string) {
  return db.asService((q) => q.query<{ id: string; provider: string; nature: string; amount_cents: number; currency: string; fx_rate_cents: number | null; fx_source: string | null; fx_date: string | null; note: string | null }>(
    "select id, provider, nature, amount_cents, currency, fx_rate_cents, fx_source, fx_date::text, note from admin_cost_entries where month = $1::date order by created_at desc", [`${month}-01`],
  ));
}
