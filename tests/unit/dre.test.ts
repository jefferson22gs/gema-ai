import { describe, expect, it } from "vitest";
import { buildDre, isOverdue, planPayment, shiftMonth, titleAmountInMonth, titleBalance, type DreTitle } from "@/server/finance/dre";

const cats = [
  { id: "vendas", name: "Vendas", group: "gross_revenue" as const },
  { id: "imp", name: "Impostos", group: "deduction" as const },
  { id: "cmv", name: "Custo", group: "cost" as const },
  { id: "pessoal", name: "Pessoal", group: "operating_expense" as const },
  { id: "aluguel", name: "Aluguel", group: "operating_expense" as const },
  { id: "rend", name: "Rendimentos", group: "financial_income" as const },
  { id: "juros", name: "Juros", group: "financial_expense" as const },
];
const ccs = [{ id: "com", name: "Comercial" }, { id: "adm", name: "Administrativo" }];

let seq = 0;
const t = (p: Partial<DreTitle> & Pick<DreTitle, "kind" | "amountCents" | "competenceDate">): DreTitle =>
  ({ id: `t${++seq}`, cancelled: false, categoryId: null, costCenterId: null, payments: [], ...p });

describe("DRE: competência × caixa", () => {
  it("título pago em mês diferente da competência entra em meses diferentes por regime", () => {
    const venda = t({ kind: "receivable", amountCents: 100_000, competenceDate: "2026-10-20", categoryId: "vendas", payments: [{ amountCents: 100_000, paidOn: "2026-11-05" }] });
    const outubroComp = buildDre([venda], { month: "2026-10", regime: "accrual", categories: cats });
    const outubroCaixa = buildDre([venda], { month: "2026-10", regime: "cash", categories: cats });
    const novembroComp = buildDre([venda], { month: "2026-11", regime: "accrual", categories: cats });
    const novembroCaixa = buildDre([venda], { month: "2026-11", regime: "cash", categories: cats });
    expect(outubroComp.revenueCents).toBe(100_000);
    expect(outubroCaixa.revenueCents).toBe(0);
    expect(novembroComp.revenueCents).toBe(0);
    expect(novembroCaixa.revenueCents).toBe(100_000);
  });

  it("pagamento parcial: competência pelo valor integral, caixa só pelo que foi pago no mês", () => {
    const fornecedor = t({
      kind: "payable", amountCents: 90_000, competenceDate: "2026-11-01", categoryId: "cmv",
      payments: [{ amountCents: 30_000, paidOn: "2026-11-10" }, { amountCents: 20_000, paidOn: "2026-12-10" }],
    });
    expect(buildDre([fornecedor], { month: "2026-11", regime: "accrual", categories: cats }).expenseCents).toBe(90_000);
    expect(buildDre([fornecedor], { month: "2026-11", regime: "cash", categories: cats }).expenseCents).toBe(30_000);
    expect(buildDre([fornecedor], { month: "2026-12", regime: "cash", categories: cats }).expenseCents).toBe(20_000);
    expect(titleBalance(90_000, fornecedor.payments)).toEqual({ paidCents: 50_000, openCents: 40_000, status: "partial" });
  });

  it("cancelado não entra em nenhum regime; baixa estornada não entra no caixa", () => {
    const cancelado = t({ kind: "receivable", amountCents: 50_000, competenceDate: "2026-11-03", cancelled: true, payments: [] });
    const estornado = t({ kind: "receivable", amountCents: 7_000, competenceDate: "2026-11-03", payments: [{ amountCents: 7_000, paidOn: "2026-11-04", reversed: true }] });
    expect(titleAmountInMonth(cancelado, "2026-11", "accrual")).toBe(0);
    expect(titleAmountInMonth(cancelado, "2026-11", "cash")).toBe(0);
    expect(buildDre([cancelado, estornado], { month: "2026-11", regime: "accrual" }).revenueCents).toBe(7_000);
    expect(buildDre([cancelado, estornado], { month: "2026-11", regime: "cash" }).revenueCents).toBe(0);
  });

  it("receita × despesa × resultado e estrutura gerencial", () => {
    const titles = [
      t({ kind: "receivable", amountCents: 1_000_000, competenceDate: "2026-11-02", categoryId: "vendas", costCenterId: "com" }),
      t({ kind: "receivable", amountCents: 5_000, competenceDate: "2026-11-30", categoryId: "rend" }),
      t({ kind: "payable", amountCents: 80_000, competenceDate: "2026-11-02", categoryId: "imp", costCenterId: "com" }),
      t({ kind: "payable", amountCents: 300_000, competenceDate: "2026-11-05", categoryId: "cmv", costCenterId: "com" }),
      t({ kind: "payable", amountCents: 250_000, competenceDate: "2026-11-05", categoryId: "pessoal", costCenterId: "adm" }),
      t({ kind: "payable", amountCents: 50_000, competenceDate: "2026-11-05", categoryId: "aluguel", costCenterId: "adm" }),
      t({ kind: "payable", amountCents: 2_500, competenceDate: "2026-11-15", categoryId: "juros" }),
      t({ kind: "payable", amountCents: 999_999, competenceDate: "2026-12-01", categoryId: "pessoal" }), // outro mês
    ];
    const d = buildDre(titles, { month: "2026-11", regime: "accrual", categories: cats, costCenters: ccs });
    expect(d.revenueCents).toBe(1_005_000);
    expect(d.expenseCents).toBe(682_500);
    expect(d.resultCents).toBe(322_500);
    expect(d.grossRevenueCents).toBe(1_000_000);
    expect(d.netRevenueCents).toBe(920_000);
    expect(d.grossProfitCents).toBe(620_000);
    expect(d.operatingResultCents).toBe(320_000);
    expect(d.netResultCents).toBe(322_500);
    expect(d.netResultCents).toBe(d.resultCents);
  });

  it("agrupa por categoria (receitas antes, maior valor primeiro) e por centro de custo", () => {
    const titles = [
      t({ kind: "receivable", amountCents: 10_000, competenceDate: "2026-11-02", categoryId: "vendas", costCenterId: "com" }),
      t({ kind: "receivable", amountCents: 4_000, competenceDate: "2026-11-03", categoryId: "vendas", costCenterId: "com" }),
      t({ kind: "receivable", amountCents: 1_000, competenceDate: "2026-11-03" }),
      t({ kind: "payable", amountCents: 3_000, competenceDate: "2026-11-04", categoryId: "aluguel", costCenterId: "adm" }),
      t({ kind: "payable", amountCents: 6_000, competenceDate: "2026-11-04", categoryId: "pessoal", costCenterId: "adm" }),
      t({ kind: "payable", amountCents: 500, competenceDate: "2026-11-04", categoryId: "pessoal", costCenterId: "com" }),
      // Categoria de despesa num título a receber cai no grupo padrão (receita sem categoria).
      t({ kind: "receivable", amountCents: 200, competenceDate: "2026-11-04", categoryId: "pessoal" }),
    ];
    const d = buildDre(titles, { month: "2026-11", regime: "accrual", categories: cats, costCenters: ccs });
    expect(d.byCategory.map((c) => [c.name, c.kind, c.cents])).toEqual([
      ["Vendas", "revenue", 14_000],
      ["Sem categoria", "revenue", 1_200],
      ["Pessoal", "expense", 6_500],
      ["Aluguel", "expense", 3_000],
    ]);
    expect(d.byCostCenter).toEqual([
      { costCenterId: "adm", name: "Administrativo", revenueCents: 0, expenseCents: 9_000, resultCents: -9_000 },
      { costCenterId: "com", name: "Comercial", revenueCents: 14_000, expenseCents: 500, resultCents: 13_500 },
      { costCenterId: null, name: "Sem centro de custo", revenueCents: 1_200, expenseCents: 0, resultCents: 1_200 },
    ]);
    const totalCc = d.byCostCenter.reduce((s, c) => s + c.resultCents, 0);
    expect(totalCc).toBe(d.resultCents);
  });

  it("determinístico: mesma entrada em outra ordem dá o mesmo resultado", () => {
    const titles = [
      t({ kind: "receivable", amountCents: 100, competenceDate: "2026-11-01", categoryId: "vendas" }),
      t({ kind: "payable", amountCents: 40, competenceDate: "2026-11-01", categoryId: "aluguel", costCenterId: "adm" }),
      t({ kind: "payable", amountCents: 40, competenceDate: "2026-11-01", categoryId: "pessoal", costCenterId: "com" }),
    ];
    const a = buildDre(titles, { month: "2026-11", regime: "accrual", categories: cats, costCenters: ccs });
    const b = buildDre([...titles].reverse(), { month: "2026-11", regime: "accrual", categories: cats, costCenters: ccs });
    expect(b).toEqual(a);
  });

  it("mês inválido é recusado", () => {
    expect(() => buildDre([], { month: "2026-13", regime: "cash" })).toThrow(/Mês inválido/);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
});

describe("baixa e vencidos", () => {
  it("baixa parcial, total e recusas", () => {
    const b = titleBalance(10_000, [{ amountCents: 4_000, paidOn: "2026-11-01" }]);
    expect(planPayment(b, 1_000)).toEqual({ amountCents: 1_000, settles: false });
    expect(planPayment(b)).toEqual({ amountCents: 6_000, settles: true });
    expect(() => planPayment(b, 6_001)).toThrow(/maior que o saldo/);
    expect(() => planPayment(b, 0)).toThrow(/inválido/);
    expect(() => planPayment(titleBalance(100, [{ amountCents: 100, paidOn: "2026-11-01" }]))).toThrow(/quitado/);
    expect(() => planPayment(titleBalance(100, [], true))).toThrow(/cancelado/);
    expect(titleBalance(100, [{ amountCents: 100, paidOn: "2026-11-01", reversed: true }]).status).toBe("open");
  });

  it("vencido: saldo em aberto e vencimento antes de hoje", () => {
    expect(isOverdue("open", "2026-11-29", "2026-11-30")).toBe(true);
    expect(isOverdue("partial", "2026-11-29", "2026-11-30")).toBe(true);
    expect(isOverdue("open", "2026-11-30", "2026-11-30")).toBe(false);
    expect(isOverdue("paid", "2026-01-01", "2026-11-30")).toBe(false);
    expect(isOverdue("cancelled", "2026-01-01", "2026-11-30")).toBe(false);
  });
});
