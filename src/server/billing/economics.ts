/**
 * Unit economics por workspace (SAAS-03). Puro e determinístico: taxas vêm da configuração (tabela provider_cost_rates,
 * editável no Super Admin), nunca fixadas no código. Valores em centavos de real; custo de IA chega em US$ e é
 * convertido pela cotação configurada. Estimativa gerencial — não é contabilidade.
 */
export interface CostRates {
  /** Centavos de real por US$ 1 (ex.: 550 = R$ 5,50). */
  usdBrlCents: number;
  perEmailCents: number;
  perWhatsappMessageCents: number;
  perBankConnectionMonthCents: number;
  perGbStorageMonthCents: number;
  /** Infra fixa rateada por workspace/mês (hospedagem, banco, monitoramento). */
  fixedPerWorkspaceMonthCents: number;
  /** Taxa do gateway de pagamento: percentual sobre a receita + fixo por cobrança. */
  paymentFeePct: number;
  paymentFeeFixedCents: number;
}

export interface WorkspaceUsage {
  workspaceId: string;
  planId: string;
  /** Receita reconhecida no mês (centavos). 0 em trial. */
  revenueCents: number;
  aiCostUsd: number;
  emails: number;
  whatsappMessages: number;
  bankConnections: number;
  storageMb: number;
}

export interface UnitEconomics {
  workspaceId: string;
  planId: string;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  /** null quando não há receita (trial/cortesia). */
  marginPct: number | null;
  breakdown: { ai: number; email: number; whatsapp: number; banking: number; storage: number; fixed: number; payment: number };
}

const RATE_KEYS: (keyof CostRates)[] = [
  "usdBrlCents", "perEmailCents", "perWhatsappMessageCents", "perBankConnectionMonthCents", "perGbStorageMonthCents",
  "fixedPerWorkspaceMonthCents", "paymentFeePct", "paymentFeeFixedCents",
];

function assertRates(r: CostRates) {
  for (const k of RATE_KEYS) {
    const v = r[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`Taxa de custo inválida: ${k}.`);
  }
}

export function unitEconomics(u: WorkspaceUsage, rates: CostRates): UnitEconomics {
  assertRates(rates);
  const breakdown = {
    ai: Math.round(u.aiCostUsd * rates.usdBrlCents),
    email: Math.round(u.emails * rates.perEmailCents),
    whatsapp: Math.round(u.whatsappMessages * rates.perWhatsappMessageCents),
    banking: Math.round(u.bankConnections * rates.perBankConnectionMonthCents),
    storage: Math.round((u.storageMb / 1024) * rates.perGbStorageMonthCents),
    fixed: Math.round(rates.fixedPerWorkspaceMonthCents),
    payment: u.revenueCents > 0 ? Math.round((u.revenueCents * rates.paymentFeePct) / 100) + Math.round(rates.paymentFeeFixedCents) : 0,
  };
  const costCents = Object.values(breakdown).reduce((t, v) => t + v, 0);
  const marginCents = u.revenueCents - costCents;
  return {
    workspaceId: u.workspaceId,
    planId: u.planId,
    revenueCents: u.revenueCents,
    costCents,
    marginCents,
    marginPct: u.revenueCents > 0 ? Math.round((marginCents / u.revenueCents) * 1000) / 10 : null,
    breakdown,
  };
}

export interface CostAlert {
  code: "negative_margin" | "low_margin" | "ai_dominant";
  message: string;
}

export function costAlerts(e: UnitEconomics, policy: { minMarginPct: number; maxAiSharePct: number }): CostAlert[] {
  const out: CostAlert[] = [];
  if (e.revenueCents > 0 && e.marginCents < 0) out.push({ code: "negative_margin", message: "Custo acima da receita deste cliente." });
  else if (e.marginPct !== null && e.marginPct < policy.minMarginPct) out.push({ code: "low_margin", message: `Margem ${e.marginPct}% abaixo do mínimo de ${policy.minMarginPct}%.` });
  if (e.costCents > 0 && (e.breakdown.ai / e.costCents) * 100 > policy.maxAiSharePct) {
    out.push({ code: "ai_dominant", message: `IA representa mais de ${policy.maxAiSharePct}% do custo.` });
  }
  return out;
}

/** Agregado por plano: soma receitas/custos e margem média ponderada. */
export function byPlan(items: UnitEconomics[]) {
  const map = new Map<string, { planId: string; workspaces: number; revenueCents: number; costCents: number }>();
  for (const i of items) {
    const p = map.get(i.planId) ?? { planId: i.planId, workspaces: 0, revenueCents: 0, costCents: 0 };
    p.workspaces++;
    p.revenueCents += i.revenueCents;
    p.costCents += i.costCents;
    map.set(i.planId, p);
  }
  return [...map.values()].map((p) => ({
    ...p,
    marginCents: p.revenueCents - p.costCents,
    marginPct: p.revenueCents > 0 ? Math.round(((p.revenueCents - p.costCents) / p.revenueCents) * 1000) / 10 : null,
  })).sort((a, b) => a.planId.localeCompare(b.planId));
}
