import { describe, expect, it } from "vitest";
import { balancesFrom, splitExpense, suggestSettlements } from "@/server/finance/split";

const A = "a0000000-0000-4000-8000-000000000001";
const B = "b0000000-0000-4000-8000-000000000002";
const C = "c0000000-0000-4000-8000-000000000003";

describe("divisão de despesa (FAM-01)", () => {
  it("igual: soma exata e centavos de sobra distribuídos de forma determinística", () => {
    const s = splitExpense(10000, { mode: "equal", members: [C, A, B] });
    expect(s).toEqual([{ userId: A, cents: 3334 }, { userId: B, cents: 3333 }, { userId: C, cents: 3333 }]);
    expect(splitExpense(10000, { mode: "equal", members: [B, C, A] })).toEqual(s); // ordem de entrada não muda
    expect(splitExpense(2, { mode: "equal", members: [A, B, C] }).map((x) => x.cents)).toEqual([1, 1, 0]);
  });

  it("valores exatos precisam somar o total", () => {
    expect(splitExpense(10000, { mode: "exact", shares: { [A]: 7000, [B]: 3000 } })).toEqual([{ userId: A, cents: 7000 }, { userId: B, cents: 3000 }]);
    expect(() => splitExpense(10000, { mode: "exact", shares: { [A]: 7000, [B]: 2999 } })).toThrow(/somar/);
    expect(() => splitExpense(10000, { mode: "exact", shares: { [A]: -1, [B]: 10001 } })).toThrow(/inválid/);
  });

  it("percentual em pontos-base (100% = 10000) com sobra para o maior resto", () => {
    const s = splitExpense(10001, { mode: "percent", basisPoints: { [A]: 3333, [B]: 3333, [C]: 3334 } });
    expect(s.reduce((t, x) => t + x.cents, 0)).toBe(10001);
    expect(s).toEqual([{ userId: A, cents: 3333 }, { userId: B, cents: 3333 }, { userId: C, cents: 3335 }]);
    expect(() => splitExpense(100, { mode: "percent", basisPoints: { [A]: 5000, [B]: 4000 } })).toThrow(/100%/);
  });

  it("rejeita total inválido, participante repetido ou ninguém", () => {
    expect(() => splitExpense(0, { mode: "equal", members: [A] })).toThrow();
    expect(() => splitExpense(1.5, { mode: "equal", members: [A] })).toThrow();
    expect(() => splitExpense(100, { mode: "equal", members: [] })).toThrow(/participante/);
    expect(() => splitExpense(100, { mode: "equal", members: [A, A] })).toThrow(/repetid/);
  });
});

describe("saldos e acertos", () => {
  const expenses = [
    { paidBy: A, shares: splitExpense(30000, { mode: "equal", members: [A, B, C] }) }, // A pagou 300
    { paidBy: B, shares: splitExpense(6000, { mode: "equal", members: [A, B, C] }) }, // B pagou 60
  ];

  it("saldo líquido = pago − devido + acertos, somando zero", () => {
    const bal = balancesFrom(expenses, [{ from: C, to: A, cents: 5000 }]);
    expect(bal).toEqual({ [A]: 30000 - 12000 - 5000, [B]: 6000 - 12000, [C]: -12000 + 5000 });
    expect(Object.values(bal).reduce((t, v) => t + v, 0)).toBe(0);
  });

  it("sugere o mínimo de pagamentos para zerar, determinístico", () => {
    const plan = suggestSettlements(balancesFrom(expenses, []));
    expect(plan).toEqual([{ from: C, to: A, cents: 12000 }, { from: B, to: A, cents: 6000 }]);
    const after = balancesFrom(expenses, plan);
    expect(Object.values(after).every((v) => v === 0)).toBe(true);
    expect(suggestSettlements({ [A]: 0, [B]: 0 })).toEqual([]);
  });
});
