import { describe, expect, it } from "vitest";
import { SIMULATION_SCALES, averageUsage, breakEven, costAlerts, projectBusiness, simulateSubscribers, unitEconomics, type CostRates, type WorkspaceUsage } from "@/server/billing/economics";

const rates: CostRates = {
  usdBrlCents: 550, // US$ 1 = R$ 5,50
  perEmailCents: 1, // R$ 0,01
  perWhatsappMessageCents: 5,
  perBankConnectionMonthCents: 300,
  perGbStorageMonthCents: 12,
  fixedPerWorkspaceMonthCents: 100,
  paymentFeePct: 2.99,
  paymentFeeFixedCents: 49,
};

const usage = (p: Partial<WorkspaceUsage>): WorkspaceUsage => ({
  workspaceId: "w", planId: "premium", revenueCents: 5990, aiCostUsd: 0, emails: 0, whatsappMessages: 0, bankConnections: 0, storageMb: 0, ...p,
});

describe("custo por cliente e margem (SAAS-03)", () => {
  it("soma cada provedor com as taxas configuradas e calcula margem", () => {
    const r = unitEconomics(usage({ aiCostUsd: 1, emails: 100, whatsappMessages: 200, bankConnections: 2, storageMb: 2048 }), rates);
    expect(r.breakdown).toEqual({ ai: 550, email: 100, whatsapp: 1000, banking: 600, storage: 24, fixed: 100, payment: Math.round(5990 * 0.0299) + 49 });
    expect(r.costCents).toBe(550 + 100 + 1000 + 600 + 24 + 100 + 228);
    expect(r.marginCents).toBe(5990 - r.costCents);
    expect(r.marginPct).toBe(Math.round(((5990 - r.costCents) / 5990) * 1000) / 10);
  });

  it("sem receita (trial): sem taxa de pagamento e margem percentual nula", () => {
    const r = unitEconomics(usage({ revenueCents: 0, aiCostUsd: 0.1 }), rates);
    expect(r.breakdown.payment).toBe(0);
    expect(r.marginPct).toBeNull();
    expect(r.marginCents).toBe(-r.costCents);
  });

  it("arredonda centavos de forma determinística (custo de IA fracionário)", () => {
    expect(unitEconomics(usage({ aiCostUsd: 0.001 }), rates).breakdown.ai).toBe(1); // 0,55 centavo → 1
    expect(unitEconomics(usage({ aiCostUsd: 0.0009 }), rates).breakdown.ai).toBe(0);
  });

  it("alertas: margem negativa, abaixo do mínimo e custo de IA dominante", () => {
    const neg = unitEconomics(usage({ aiCostUsd: 20 }), rates);
    expect(costAlerts(neg, { minMarginPct: 30, maxAiSharePct: 50 }).map((a) => a.code)).toEqual(expect.arrayContaining(["negative_margin", "ai_dominant"]));
    const low = unitEconomics(usage({ whatsappMessages: 700 }), rates);
    expect(costAlerts(low, { minMarginPct: 60, maxAiSharePct: 50 }).map((a) => a.code)).toEqual(["low_margin"]);
    expect(costAlerts(unitEconomics(usage({}), rates), { minMarginPct: 10, maxAiSharePct: 50 })).toEqual([]);
  });

  it("rejeita taxas inválidas (negativas ou ausentes)", () => {
    expect(() => unitEconomics(usage({}), { ...rates, usdBrlCents: -1 })).toThrow(/inválid/);
    expect(() => unitEconomics(usage({}), { ...rates, paymentFeePct: Number.NaN })).toThrow(/inválid/);
  });
});

describe("simulador do plano único (R$ 21,90)", () => {
  const avg = { aiCostUsd: 0.2, emails: 10, whatsappMessages: 60, bankConnections: 1, storageMb: 512 };

  it("uma escala reproduz exatamente unitEconomics × N (mesma regra do relatório real)", () => {
    const one = unitEconomics(usage({ revenueCents: 2190, ...avg }), rates);
    const [r100, r100k] = simulateSubscribers(2190, avg, rates, [100, 100_000]);
    expect(r100.revenueCents).toBe(219_000);
    expect(r100.costCents).toBe(one.costCents * 100);
    expect(r100.costPerSubscriberCents).toBe(one.costCents);
    expect(r100k.revenueCents).toBe(219_000_000);
    expect(r100k.breakdown.whatsapp).toBe(one.breakdown.whatsapp * 100_000);
    expect(r100k.marginPct).toBe(one.marginPct);
  });

  it("escalas padrão vão de 100 a 100.000 assinantes", () => {
    expect(simulateSubscribers(2190, avg, rates).map((r) => r.subscribers)).toEqual([...SIMULATION_SCALES]);
    expect(SIMULATION_SCALES[0]).toBe(100);
    expect(SIMULATION_SCALES.at(-1)).toBe(100_000);
  });

  it("uso pesado gera margem negativa visível (não esconde prejuízo)", () => {
    const [r] = simulateSubscribers(2190, { ...avg, aiCostUsd: 5 }, rates, [100]);
    expect(r.marginCents).toBeLessThan(0);
    expect(r.marginPct).toBeLessThan(0);
  });

  it("rejeita preço, premissa ou escala inválidos", () => {
    expect(() => simulateSubscribers(21.9, avg, rates)).toThrow(/Preço/);
    expect(() => simulateSubscribers(2190, { ...avg, emails: -1 }, rates)).toThrow(/emails/);
    expect(() => simulateSubscribers(2190, avg, rates, [0])).toThrow(/assinantes/);
  });

  it("averageUsage tira a média medida e devolve zeros sem workspaces", () => {
    expect(averageUsage([])).toEqual({ aiCostUsd: 0, emails: 0, whatsappMessages: 0, bankConnections: 0, storageMb: 0 });
    const m = averageUsage([usage({ emails: 10, aiCostUsd: 0.1 }), usage({ emails: 20, aiCostUsd: 0.3 })]);
    expect(m.emails).toBe(15);
    expect(m.aiCostUsd).toBe(0.2);
  });
});

describe("simulador V7: premissas de negócio", () => {
  const avg = { aiCostUsd: 0.1, emails: 5, whatsappMessages: 30, bankConnections: 0, storageMb: 100 };
  it("aplica impostos, custo fixo e reposição por churn sobre a receita", () => {
    const [row] = projectBusiness(simulateSubscribers(2190, avg, rates, [1000]), { fixedMonthlyCents: 500_000, taxPct: 6, churnPct: 5, cacCents: 3000 });
    expect(row.taxCents).toBe(Math.round(2_190_000 * 0.06));
    expect(row.replacementPerMonth).toBe(50);
    expect(row.acquisitionCents).toBe(150_000);
    expect(row.resultCents).toBe(2_190_000 - row.costCents - row.taxCents - 500_000 - 150_000);
    expect(row.annualRevenueCents).toBe(2_190_000 * 12);
  });
  it("ponto de equilíbrio; sem margem positiva, não existe", () => {
    expect(breakEven(2190, 500, { fixedMonthlyCents: 100_000, taxPct: 0, churnPct: 0, cacCents: 0 })).toBe(Math.ceil(100_000 / 1690));
    expect(breakEven(2190, 2500, { fixedMonthlyCents: 100_000, taxPct: 0, churnPct: 0, cacCents: 0 })).toBeNull();
    expect(() => projectBusiness([], { fixedMonthlyCents: -1, taxPct: 0, churnPct: 0, cacCents: 0 })).toThrow(/inválida/);
  });
});
