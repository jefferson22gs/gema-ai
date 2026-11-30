import { describe, expect, it } from "vitest";
import { costAlerts, unitEconomics, type CostRates, type WorkspaceUsage } from "@/server/billing/economics";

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
