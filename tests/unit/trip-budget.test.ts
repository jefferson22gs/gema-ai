import { describe, expect, it } from "vitest";
import { computeTripBudget, splitPerPerson, TRIP_CATEGORIES, WARNING_PERCENT } from "@/server/travel/budget";
import { tripDays } from "@/server/services/trips";

describe("orçamento de viagem: planejado x real (centavos)", () => {
  it("soma por categoria, restante e percentual inteiro; ordem fixa das categorias", () => {
    const r = computeTripBudget(
      [
        { category: "lodging", plannedCents: 300_000 },
        { category: "transport", plannedCents: 150_000 },
        { category: "food", plannedCents: 80_000 },
      ],
      [
        { category: "lodging", amountCents: 120_000, kind: "expense" },
        { category: "lodging", amountCents: 120_001, kind: "expense" },
        { category: "transport", amountCents: 160_000, kind: "expense" },
        { category: "food", amountCents: 10_000, kind: "expense" },
      ],
    );
    expect(r.lines.map((l) => l.category)).toEqual(["transport", "lodging", "food"]);
    expect(r.lines.find((l) => l.category === "lodging")).toEqual({
      category: "lodging", plannedCents: 300_000, spentCents: 240_001, remainingCents: 59_999, percentUsed: 80, status: "warning",
    });
    expect(r.lines.find((l) => l.category === "transport")).toMatchObject({ remainingCents: -10_000, percentUsed: 106, status: "over" });
    expect(r.lines.find((l) => l.category === "food")).toMatchObject({ percentUsed: 12, status: "ok" });
    expect(r).toMatchObject({ plannedCents: 530_000, spentCents: 410_001, remainingCents: 119_999, percentUsed: 77, status: "ok" });
  });

  it("gasto sem planejamento aparece como não planejado; estorno abate e nunca deixa negativo", () => {
    const r = computeTripBudget(
      [{ category: "food", plannedCents: 0 }],
      [
        { category: "shopping", amountCents: 5_000, kind: "expense" },
        { category: "activities", amountCents: 9_990, kind: "expense" },
        { category: "activities", amountCents: 2_000, kind: "refund" },
        { category: "other", amountCents: 1_000, kind: "refund" },
      ],
    );
    expect(r.lines).toEqual([
      { category: "food", plannedCents: 0, spentCents: 0, remainingCents: 0, percentUsed: null, status: "ok" },
      { category: "activities", plannedCents: 0, spentCents: 7_990, remainingCents: -7_990, percentUsed: null, status: "unplanned" },
      { category: "shopping", plannedCents: 0, spentCents: 5_000, remainingCents: -5_000, percentUsed: null, status: "unplanned" },
      { category: "other", plannedCents: 0, spentCents: 0, remainingCents: 0, percentUsed: null, status: "ok" },
    ]);
    expect(r.spentCents).toBe(12_990);
    expect(r.status).toBe("unplanned");
  });

  it("limiar de alerta exato e estouro por 1 centavo", () => {
    expect(WARNING_PERCENT).toBe(80);
    const at = (spent: number) => computeTripBudget([{ category: "other", plannedCents: 10_000 }], [{ category: "other", amountCents: spent, kind: "expense" }]).lines[0];
    expect(at(7_999).status).toBe("ok");
    expect(at(8_000).status).toBe("warning");
    expect(at(10_000)).toMatchObject({ status: "warning", percentUsed: 100, remainingCents: 0 });
    expect(at(10_001)).toMatchObject({ status: "over", percentUsed: 100, remainingCents: -1 });
  });

  it("sem dados: vazio e zerado", () => {
    expect(computeTripBudget([], [])).toEqual({ lines: [], plannedCents: 0, spentCents: 0, remainingCents: 0, percentUsed: null, status: "ok" });
  });

  it("rejeita valores não inteiros, negativos, categoria inválida ou repetida", () => {
    expect(() => computeTripBudget([{ category: "food", plannedCents: 10.5 }], [])).toThrow(RangeError);
    expect(() => computeTripBudget([{ category: "food", plannedCents: -1 }], [])).toThrow(RangeError);
    expect(() => computeTripBudget([], [{ category: "food", amountCents: 0, kind: "expense" }])).toThrow(RangeError);
    expect(() => computeTripBudget([{ category: "hotel" as never, plannedCents: 1 }], [])).toThrow(/categoria inválida/);
    expect(() => computeTripBudget([{ category: "food", plannedCents: 1 }, { category: "food", plannedCents: 2 }], [])).toThrow(/repetida/);
  });

  it("lista de categorias estável (usada no banco e na UI)", () => {
    expect(TRIP_CATEGORIES).toEqual(["transport", "lodging", "food", "activities", "shopping", "insurance", "other"]);
  });
});

describe("divisão por pessoa sem perder centavos", () => {
  it.each([
    [10_000, 3, [3_334, 3_333, 3_333]],
    [1, 2, [1, 0]],
    [0, 4, [0, 0, 0, 0]],
    [99_999, 1, [99_999]],
  ])("%i / %i", (total, n, out) => {
    const parts = splitPerPerson(total, n);
    expect(parts).toEqual(out);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
  });

  it("entradas inválidas", () => {
    expect(() => splitPerPerson(100, 0)).toThrow(RangeError);
    expect(() => splitPerPerson(10.1, 2)).toThrow(RangeError);
  });
});

describe("dias da viagem", () => {
  it("inclui ida e volta, atravessa mês/ano", () => {
    expect(tripDays("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(tripDays("2026-02-28", "2026-02-28")).toEqual(["2026-02-28"]);
  });
});
