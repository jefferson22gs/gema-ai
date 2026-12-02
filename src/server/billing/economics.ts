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

/** Premissas de uso médio por assinante/mês para o simulador (editáveis no Super Admin). */
export interface UsageAssumptions {
  aiCostUsd: number;
  emails: number;
  whatsappMessages: number;
  bankConnections: number;
  storageMb: number;
}

export interface SimulationRow {
  subscribers: number;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  marginPct: number | null;
  costPerSubscriberCents: number;
  breakdown: UnitEconomics["breakdown"];
}

export const SIMULATION_SCALES = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000] as const;

/**
 * Simulação gerencial do plano único: N assinantes pagantes, todos no mesmo preço e no mesmo uso médio.
 * Reaproveita `unitEconomics` (mesma regra do relatório real) e multiplica — custo linear, sem ganho de escala
 * presumido. Não é projeção de vendas: o número de assinantes é hipótese do operador.
 */
export function simulateSubscribers(priceCents: number, usage: UsageAssumptions, rates: CostRates, scales: readonly number[] = SIMULATION_SCALES): SimulationRow[] {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new Error("Preço inválido.");
  for (const [k, v] of Object.entries(usage)) {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`Premissa de uso inválida: ${k}.`);
  }
  const one = unitEconomics({ workspaceId: "sim", planId: "sim", revenueCents: priceCents, ...usage }, rates);
  return scales.map((n) => {
    if (!Number.isInteger(n) || n < 1) throw new Error("Quantidade de assinantes inválida.");
    const revenueCents = one.revenueCents * n;
    const costCents = one.costCents * n;
    const marginCents = revenueCents - costCents;
    const breakdown = Object.fromEntries(Object.entries(one.breakdown).map(([k, v]) => [k, v * n])) as UnitEconomics["breakdown"];
    return {
      subscribers: n, revenueCents, costCents, marginCents, breakdown, costPerSubscriberCents: one.costCents,
      marginPct: revenueCents > 0 ? Math.round((marginCents / revenueCents) * 1000) / 10 : null,
    };
  });
}

/** Premissas de negócio do simulador (V7 §11). Tudo é projeção. */
export interface BusinessAssumptions {
  /** Custos fixos mensais da empresa além da infra rateada (centavos). */
  fixedMonthlyCents: number;
  /** Impostos sobre a receita (%). */
  taxPct: number;
  /** Churn mensal estimado (%). */
  churnPct: number;
  /** Custo de aquisição por assinante (centavos). */
  cacCents: number;
}

export interface ProjectionRow extends SimulationRow {
  taxCents: number;
  fixedCents: number;
  resultCents: number;
  annualRevenueCents: number;
  /** Assinantes a repor por mês por churn e o custo de aquisição disso. */
  replacementPerMonth: number;
  acquisitionCents: number;
}

export function projectBusiness(rows: SimulationRow[], b: BusinessAssumptions): ProjectionRow[] {
  for (const [k, v] of Object.entries(b)) if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`Premissa inválida: ${k}.`);
  if (b.taxPct > 100 || b.churnPct > 100) throw new Error("Percentual acima de 100%.");
  return rows.map((r) => {
    const taxCents = Math.round((r.revenueCents * b.taxPct) / 100);
    const replacementPerMonth = Math.round((r.subscribers * b.churnPct) / 100);
    const acquisitionCents = replacementPerMonth * Math.round(b.cacCents);
    const resultCents = r.revenueCents - r.costCents - taxCents - Math.round(b.fixedMonthlyCents) - acquisitionCents;
    return { ...r, taxCents, fixedCents: Math.round(b.fixedMonthlyCents), resultCents, annualRevenueCents: r.revenueCents * 12, replacementPerMonth, acquisitionCents };
  });
}

/** Menor número de assinantes com resultado ≥ 0 (null se a margem por assinante não cobre os custos). */
export function breakEven(priceCents: number, variablePerSubCents: number, b: BusinessAssumptions): number | null {
  const perSub = priceCents - variablePerSubCents - (priceCents * b.taxPct) / 100 - (b.churnPct / 100) * b.cacCents;
  if (perSub <= 0) return null;
  return Math.ceil(b.fixedMonthlyCents / perSub);
}

/** Média de uso medida no mês (base inicial das premissas); zeros quando não há workspace. */
export function averageUsage(items: WorkspaceUsage[]): UsageAssumptions {
  if (!items.length) return { aiCostUsd: 0, emails: 0, whatsappMessages: 0, bankConnections: 0, storageMb: 0 };
  const sum = items.reduce((t, i) => ({
    aiCostUsd: t.aiCostUsd + i.aiCostUsd, emails: t.emails + i.emails, whatsappMessages: t.whatsappMessages + i.whatsappMessages,
    bankConnections: t.bankConnections + i.bankConnections, storageMb: t.storageMb + i.storageMb,
  }), { aiCostUsd: 0, emails: 0, whatsappMessages: 0, bankConnections: 0, storageMb: 0 });
  const n = items.length;
  const r = (v: number, d = 2) => Math.round((v / n) * 10 ** d) / 10 ** d;
  return { aiCostUsd: r(sum.aiCostUsd, 4), emails: r(sum.emails), whatsappMessages: r(sum.whatsappMessages), bankConnections: r(sum.bankConnections), storageMb: r(sum.storageMb) };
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
