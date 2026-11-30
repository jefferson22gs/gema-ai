import { describe, expect, it } from "vitest";
import {
  cardLimitUsage, documentsExpiring, goalsReached, lowBalance, previousMonths, spendingAboveAverage, spendingConfidence, type CategorySpend,
} from "@/server/insights/detectors";
import { buildInsights, type InsightInputs } from "@/server/insights/generators";

describe("detectores determinísticos (AUT-03)", () => {
  it("meses-base são os 3 meses civis completos anteriores (virada de ano)", () => {
    expect(previousMonths("2026-02-10", 3)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("gasto acima do padrão: compara com a média dos 3 meses anteriores (meses vazios contam zero)", () => {
    const cats: CategorySpend[] = [
      { categoryKey: "a", categoryName: "Mercado", byMonth: { "2026-08": 100000, "2026-09": 100000, "2026-10": 100000, "2026-11": 140000 } },
      { categoryKey: "b", categoryName: "Lazer", byMonth: { "2026-10": 30000, "2026-11": 12000 } }, // média 10000 ⇒ +20%
      { categoryKey: "c", categoryName: "Novo", byMonth: { "2026-11": 99999 } }, // sem histórico: não dispara
    ];
    const r = spendingAboveAverage(cats, "2026-11-20", 30);
    expect(r.result).toHaveLength(1);
    expect(r.result[0]).toMatchObject({ categoryName: "Mercado", currentCents: 140000, averageCents: 100000, increasePct: 40, monthsWithData: 3 });
    expect(r.formula).toContain("2026-08, 2026-09, 2026-10");
    expect(spendingAboveAverage(cats, "2026-11-20", 10).result.map((a) => a.categoryName)).toEqual(["Mercado", "Lazer"]);
    // Exatamente no limiar não dispara (estritamente acima).
    expect(spendingAboveAverage([{ categoryKey: "x", categoryName: "X", byMonth: { "2026-10": 30000, "2026-11": 13000 } }], "2026-11-20", 30).result).toEqual([]);
    expect(spendingConfidence(1)).toBe(0.5);
    expect(spendingConfidence(3)).toBe(0.9);
  });

  it("fatura em 80% do limite", () => {
    const r = cardLimitUsage([
      { id: "1", name: "Nubank", limitCents: 100000, openBillsCents: [50000, 30000] },
      { id: "2", name: "Inter", limitCents: 100000, openBillsCents: [79900] },
      { id: "3", name: "Sem limite", limitCents: 0, openBillsCents: [1000] },
    ], 80);
    expect(r.result).toEqual([{ id: "1", name: "Nubank", limitCents: 100000, usedCents: 80000, usagePct: 80 }]);
  });

  it("saldo baixo, documento vencendo e meta atingida", () => {
    expect(lowBalance(9999, 10000).result).toEqual({ below: true, gapCents: 1 });
    expect(lowBalance(10000, 10000).result.below).toBe(false);
    const docs = documentsExpiring([
      { id: "d1", fileName: "CNH.pdf", kind: "id", expiresOn: "2026-11-25" },
      { id: "d2", fileName: "Velho.pdf", kind: "other", expiresOn: "2026-11-01" },
      { id: "d3", fileName: "Longe.pdf", kind: "other", expiresOn: "2027-06-01" },
    ], "2026-11-20", 30);
    expect(docs.result.map((d) => [d.id, d.daysLeft])).toEqual([["d1", 5]]);
    const goals = goalsReached([
      { id: "g1", name: "Viagem", targetCents: 500000, savedCents: 500000 },
      { id: "g2", name: "Carro", targetCents: 500000, savedCents: 499999 },
    ], "2026-11-20");
    expect(goals.result.map((g) => g.id)).toEqual(["g1"]);
  });
});

describe("gerador de insights (INS-01)", () => {
  const inputs: InsightInputs = {
    today: "2026-11-20",
    now: new Date("2026-11-20T12:00:00Z"),
    balance: { balanceCents: 20000, accounts: 1, transactions: 5 },
    cashflowEvents: [{ date: "2026-11-25", deltaCents: -50000, label: "Aluguel", source: "pending" }],
    categorySpend: [{ categoryKey: "a", categoryName: "Mercado", byMonth: { "2026-08": 100000, "2026-09": 100000, "2026-10": 100000, "2026-11": 150000 } }],
    cards: [{ id: "c1", name: "Nubank", limitCents: 100000, openBillsCents: [90000] }],
    documents: [{ id: "d1", fileName: "CNH.pdf", kind: "id", expiresOn: "2026-11-27" }],
    goals: [{ id: "g1", name: "Reserva", targetCents: 100000, savedCents: 120000 }],
    priceChanges: [],
  };

  it("cada insight tem origem rastreável (regra, fórmula, entradas, resultado) e números do motor", () => {
    const list = buildInsights(inputs);
    expect(list.map((i) => i.kind).sort()).toEqual(["card_limit_usage", "document_expiring", "goal_reached", "low_balance", "spending_above_average"]);
    for (const i of list) {
      expect(i.source.rule).toBeTruthy();
      expect(i.source.formula).toBeTruthy();
      expect(i.source.inputs).toBeTypeOf("object");
      expect(i.source.result).toBeDefined();
      expect(i.source.computedAt).toBe("2026-11-20T12:00:00.000Z");
      expect(i.confidence).toBeGreaterThan(0);
      expect(i.confidence).toBeLessThanOrEqual(1);
    }
    const low = list.find((i) => i.kind === "low_balance")!;
    expect(low.source.result).toMatchObject({ negative: true, lowestBalanceCents: -30000, lowestDate: "2026-11-25" });
    expect(low.explanation.replace(/\s/g, " ")).toContain("R$ 200,00");
    const spend = list.find((i) => i.kind === "spending_above_average")!;
    expect(spend.periodKey).toBe("2026-11:a");
    expect(spend.explanation.replace(/\s/g, " ")).toMatch(/50% acima da média mensal de R\$ 1\.000,00/);
  });

  it("é determinístico e sem dados não inventa insight", () => {
    expect(buildInsights(inputs)).toEqual(buildInsights(inputs));
    const empty = buildInsights({ ...inputs, balance: { balanceCents: 0, accounts: 0, transactions: 0 }, cashflowEvents: [], categorySpend: [], cards: [], documents: [], goals: [] });
    expect(empty).toEqual([]);
  });
});
