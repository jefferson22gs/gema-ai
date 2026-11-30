import type { Database } from "@/lib/db/types";
import { byPlan, costAlerts, unitEconomics, type CostRates, type WorkspaceUsage } from "./economics";

export interface RatesRow extends CostRates {
  id: number;
  minMarginPct: number;
  maxAiSharePct: number;
  note: string | null;
  createdAt: Date;
}

export async function currentRates(db: Database): Promise<RatesRow | null> {
  const [r] = await db.asService((q) => q.query<Record<string, unknown>>("select * from provider_cost_rates order by id desc limit 1"));
  if (!r) return null;
  const n = (k: string) => Number(r[k]);
  return {
    id: n("id"), usdBrlCents: n("usd_brl_cents"), perEmailCents: n("per_email_cents"), perWhatsappMessageCents: n("per_whatsapp_message_cents"),
    perBankConnectionMonthCents: n("per_bank_connection_month_cents"), perGbStorageMonthCents: n("per_gb_storage_month_cents"),
    fixedPerWorkspaceMonthCents: n("fixed_per_workspace_month_cents"), paymentFeePct: n("payment_fee_pct"), paymentFeeFixedCents: n("payment_fee_fixed_cents"),
    minMarginPct: n("min_margin_pct"), maxAiSharePct: n("max_ai_share_pct"), note: (r.note as string | null) ?? null, createdAt: r.created_at as Date,
  };
}

/**
 * Uso do mês corrente por workspace (só contagens agregadas — nenhum conteúdo de cliente).
 * Receita = preço mensal do plano para assinaturas ativas (anual rateado por 12); trial/past_due sem receita reconhecida.
 */
export async function monthlyUsage(db: Database): Promise<WorkspaceUsage[]> {
  const rows = await db.asService((q) =>
    q.query<{ workspace_id: string; plan_id: string; revenue: number; ai: number; emails: number; wa: number; banks: number; storage_mb: number }>(
      `select w.id as workspace_id, coalesce(s.plan_id, w.plan_id) as plan_id,
         case when s.status = 'active' then
           case when s.billing_cycle = 'yearly' then round(coalesce(p.price_yearly_cents, p.price_cents * 12) / 12.0) else p.price_cents end
         else 0 end::bigint as revenue,
         coalesce((select sum(estimated_cost_usd) from ai_usage a where a.workspace_id = w.id and a.created_at >= date_trunc('month', now())), 0)::float8 as ai,
         (select count(*) from email_messages e where e.workspace_id = w.id and e.created_at >= date_trunc('month', now()))::int as emails,
         (select count(*) from messages m where m.workspace_id = w.id and m.provider in ('evolution', 'meta_cloud', 'baileys_whaileys')
            and m.created_at >= date_trunc('month', now()))::int as wa,
         (select count(*) from bank_connections b where b.workspace_id = w.id and b.revoked_at is null)::int as banks,
         coalesce((select sum(size_bytes) from documents d where d.workspace_id = w.id and d.deleted_at is null), 0)::float8 / 1048576 as storage_mb
       from workspaces w left join subscriptions s on s.workspace_id = w.id left join plans p on p.id = s.plan_id
       where w.deleted_at is null`,
    ),
  );
  return rows.map((r) => ({
    workspaceId: r.workspace_id, planId: r.plan_id, revenueCents: Number(r.revenue), aiCostUsd: Number(r.ai), emails: r.emails,
    whatsappMessages: r.wa, bankConnections: r.banks, storageMb: Number(r.storage_mb),
  }));
}

export async function costReport(db: Database) {
  const rates = await currentRates(db);
  if (!rates) return null;
  const items = (await monthlyUsage(db)).map((u) => unitEconomics(u, rates));
  const policy = { minMarginPct: rates.minMarginPct, maxAiSharePct: rates.maxAiSharePct };
  const flagged = items.map((i) => ({ ...i, alerts: costAlerts(i, policy) })).filter((i) => i.alerts.length);
  const total = items.reduce((t, i) => ({ revenue: t.revenue + i.revenueCents, cost: t.cost + i.costCents }), { revenue: 0, cost: 0 });
  return { rates, plans: byPlan(items), flagged, total: { ...total, margin: total.revenue - total.cost } };
}
