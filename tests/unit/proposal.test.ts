import { describe, expect, it } from "vitest";
import {
  canTransition, effectiveProposalStatus, formatQuantity, lineTotalCents, nextStatuses, parseQuantityMilli, pipelineSummary, proposalTotals,
} from "@/server/finance/proposal";

describe("itens e total da proposta", () => {
  it("total = soma de quantidade × preço, menos desconto", () => {
    const t = proposalTotals([
      { description: "Consultoria (h)", quantityMilli: 10_000, unitPriceCents: 25_000 },
      { description: "Licença", quantityMilli: 1_000, unitPriceCents: 99_990 },
    ], 10_000);
    expect(t.lines).toEqual([250_000, 99_990]);
    expect(t.subtotalCents).toBe(349_990);
    expect(t.totalCents).toBe(339_990);
  });

  it("quantidade fracionária arredonda meio-para-cima no centavo", () => {
    expect(lineTotalCents(1_500, 333)).toBe(500); // 1,5 × 3,33 = 4,995 → 5,00
    expect(lineTotalCents(1_001, 1)).toBe(1); // 0,001001 → 0,01
    expect(lineTotalCents(333, 1)).toBe(0); // 0,333 centavo → 0
    expect(lineTotalCents(500, 1)).toBe(1); // meio centavo → arredonda para cima
  });

  it("não perde precisão nos limites (BigInt)", () => {
    expect(lineTotalCents(100_000, 100_000_000_000)).toBe(10_000_000_000_000);
    expect(lineTotalCents(999_999_999, 9_999_999)).toBe(9_999_998_990_000);
    expect(() => lineTotalCents(1_000_000_000, 100_000_000_000)).toThrow(/limite/);
  });

  it("recusa entradas inválidas", () => {
    expect(() => proposalTotals([{ description: " ", quantityMilli: 1000, unitPriceCents: 1 }])).toThrow(/Descrição/);
    expect(() => proposalTotals([{ description: "x", quantityMilli: 0, unitPriceCents: 1 }])).toThrow(/Quantidade/);
    expect(() => proposalTotals([{ description: "x", quantityMilli: 1000, unitPriceCents: -1 }])).toThrow(/Preço/);
    expect(() => proposalTotals([{ description: "x", quantityMilli: 1000, unitPriceCents: 100 }], 101)).toThrow(/desconto/);
    expect(() => proposalTotals(Array.from({ length: 101 }, () => ({ description: "x", quantityMilli: 1000, unitPriceCents: 1 })))).toThrow(/100 itens/);
    expect(proposalTotals([]).totalCents).toBe(0);
  });

  it("quantidade pt-BR em milésimos", () => {
    expect(parseQuantityMilli("2")).toBe(2000);
    expect(parseQuantityMilli("1,5")).toBe(1500);
    expect(parseQuantityMilli("0.125")).toBe(125);
    expect(parseQuantityMilli("0")).toBeNull();
    expect(parseQuantityMilli("1,2345")).toBeNull();
    expect(parseQuantityMilli("abc")).toBeNull();
    expect(formatQuantity(1500)).toBe("1,5");
    expect(formatQuantity(2000)).toBe("2");
    expect(formatQuantity(125)).toBe("0,125");
  });
});

describe("status da proposta", () => {
  it("transições permitidas e finais", () => {
    expect(canTransition("draft", "sent")).toBe(true);
    expect(canTransition("sent", "accepted")).toBe(true);
    expect(canTransition("draft", "accepted")).toBe(false);
    expect(canTransition("accepted", "draft")).toBe(false);
    expect(nextStatuses("rejected")).toEqual([]);
    expect(nextStatuses("expired")).toEqual(["draft"]);
  });

  it("enviada com validade vencida aparece como expirada", () => {
    expect(effectiveProposalStatus("sent", "2026-11-29", "2026-11-30")).toBe("expired");
    expect(effectiveProposalStatus("sent", "2026-11-30", "2026-11-30")).toBe("sent");
    expect(effectiveProposalStatus("accepted", "2026-01-01", "2026-11-30")).toBe("accepted");
  });
});

describe("pipeline", () => {
  const stages = [
    { id: "g", name: "Ganho", position: 50, outcome: "won" as const },
    { id: "n", name: "Novo", position: 10, outcome: "open" as const },
    { id: "p", name: "Perdido", position: 60, outcome: "lost" as const },
    { id: "q", name: "Qualificado", position: 20, outcome: "open" as const },
  ];

  it("colunas em ordem de posição com totais por resultado e taxa de conversão", () => {
    const s = pipelineSummary(stages, [
      { id: "1", stageId: "n", amountCents: 1000 },
      { id: "2", stageId: "q", amountCents: 2000 },
      { id: "3", stageId: "g", amountCents: 5000 },
      { id: "4", stageId: "g", amountCents: 1000 },
      { id: "5", stageId: "p", amountCents: 700 },
      { id: "6", stageId: "inexistente", amountCents: 9999 },
    ]);
    expect(s.columns.map((c) => c.stage.name)).toEqual(["Novo", "Qualificado", "Ganho", "Perdido"]);
    expect(s.columns.map((c) => c.count)).toEqual([1, 1, 2, 1]);
    expect(s.openCents).toBe(3000);
    expect(s.wonCents).toBe(6000);
    expect(s.lostCents).toBe(700);
    expect(s.winRateBp).toBe(6667);
  });

  it("sem negócios fechados, taxa indefinida", () => {
    expect(pipelineSummary(stages, []).winRateBp).toBeNull();
  });
});
