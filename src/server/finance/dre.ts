/**
 * Contas a pagar/receber e DRE gerencial (BIZ-02). Puro e determinístico, em centavos inteiros; datas "YYYY-MM-DD".
 *
 * Dois regimes:
 * - competência (`accrual`): o título entra pelo valor integral no mês da data de competência;
 * - caixa (`cash`): cada baixa (pagamento/recebimento efetivo, não estornada) entra no mês em que foi paga.
 * Título cancelado não entra em nenhum regime. A IA nunca calcula DRE: chama este módulo.
 */

export type TitleKind = "payable" | "receivable";
export type TitleStatus = "open" | "partial" | "paid" | "cancelled";
export type DreRegime = "accrual" | "cash";

export type RevenueGroup = "gross_revenue" | "financial_income";
export type ExpenseGroup = "deduction" | "cost" | "operating_expense" | "financial_expense";
export type DreGroup = RevenueGroup | ExpenseGroup;

export const REVENUE_GROUPS: readonly RevenueGroup[] = ["gross_revenue", "financial_income"];
export const EXPENSE_GROUPS: readonly ExpenseGroup[] = ["deduction", "cost", "operating_expense", "financial_expense"];

export const DRE_GROUP_LABEL: Record<DreGroup, string> = {
  gross_revenue: "Receita bruta",
  financial_income: "Receitas financeiras",
  deduction: "Deduções e impostos sobre vendas",
  cost: "Custos (produtos/serviços)",
  operating_expense: "Despesas operacionais",
  financial_expense: "Despesas financeiras",
};

export const TITLE_STATUS_LABEL: Record<TitleStatus, string> = { open: "Em aberto", partial: "Parcial", paid: "Quitado", cancelled: "Cancelado" };

export interface DrePayment {
  amountCents: number;
  paidOn: string;
  reversed?: boolean;
}

export interface DreTitle {
  id: string;
  kind: TitleKind;
  amountCents: number;
  competenceDate: string;
  cancelled: boolean;
  categoryId: string | null;
  costCenterId: string | null;
  payments: DrePayment[];
}

export interface DreCategory {
  id: string;
  name: string;
  group: DreGroup;
}

export interface DreCostCenter {
  id: string;
  name: string;
}

export interface DreCategoryLine {
  categoryId: string | null;
  name: string;
  kind: "revenue" | "expense";
  group: DreGroup;
  cents: number;
}

export interface DreCostCenterLine {
  costCenterId: string | null;
  name: string;
  revenueCents: number;
  expenseCents: number;
  resultCents: number;
}

export interface DreStatement {
  month: string;
  regime: DreRegime;
  revenueCents: number;
  expenseCents: number;
  resultCents: number;
  grossRevenueCents: number;
  deductionsCents: number;
  netRevenueCents: number;
  costsCents: number;
  grossProfitCents: number;
  operatingExpensesCents: number;
  operatingResultCents: number;
  financialIncomeCents: number;
  financialExpensesCents: number;
  netResultCents: number;
  byCategory: DreCategoryLine[];
  byCostCenter: DreCostCenterLine[];
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isMonth(s: string): boolean {
  return MONTH_RE.test(s);
}

export function isDate(s: string): boolean {
  return DATE_RE.test(s);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------- Saldo e baixa

export interface TitleBalance {
  paidCents: number;
  openCents: number;
  status: TitleStatus;
}

/** Saldo do título a partir das baixas não estornadas. */
export function titleBalance(amountCents: number, payments: DrePayment[], cancelled = false): TitleBalance {
  const paid = payments.filter((p) => !p.reversed).reduce((t, p) => t + p.amountCents, 0);
  if (cancelled) return { paidCents: paid, openCents: 0, status: "cancelled" };
  const open = Math.max(0, amountCents - paid);
  return { paidCents: paid, openCents: open, status: paid <= 0 ? "open" : open === 0 ? "paid" : "partial" };
}

/**
 * Valida uma baixa (parcial ou total) contra o saldo em aberto. Sem valor ⇒ baixa total do saldo.
 * Lança erro em PT-BR quando inválida (o banco confere de novo dentro da transação, com bloqueio).
 */
export function planPayment(balance: TitleBalance, amountCents?: number): { amountCents: number; settles: boolean } {
  if (balance.status === "cancelled") throw new Error("Título cancelado não recebe baixa.");
  if (balance.openCents <= 0) throw new Error("Título já quitado.");
  const amount = amountCents ?? balance.openCents;
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Valor da baixa inválido.");
  if (amount > balance.openCents) throw new Error("A baixa não pode ser maior que o saldo em aberto.");
  return { amountCents: amount, settles: amount === balance.openCents };
}

/** Vencido: ainda tem saldo e o vencimento é anterior a hoje (data local). */
export function isOverdue(status: TitleStatus, dueDate: string, today: string): boolean {
  return (status === "open" || status === "partial") && dueDate < today;
}

// ---------------------------------------------------------------- DRE

/** Grupo padrão de título sem categoria: receita bruta (a receber) ou despesa operacional (a pagar). */
function defaultGroup(kind: TitleKind): DreGroup {
  return kind === "receivable" ? "gross_revenue" : "operating_expense";
}

function isRevenueGroup(g: DreGroup): g is RevenueGroup {
  return (REVENUE_GROUPS as readonly string[]).includes(g);
}

/** Valor do título que entra no mês, conforme o regime. */
export function titleAmountInMonth(t: DreTitle, month: string, regime: DreRegime): number {
  if (t.cancelled) return 0;
  if (regime === "accrual") return monthOf(t.competenceDate) === month ? t.amountCents : 0;
  return t.payments.filter((p) => !p.reversed && monthOf(p.paidOn) === month).reduce((s, p) => s + p.amountCents, 0);
}

export function buildDre(
  titles: DreTitle[],
  opts: { month: string; regime: DreRegime; categories?: DreCategory[]; costCenters?: DreCostCenter[] },
): DreStatement {
  if (!isMonth(opts.month)) throw new Error("Mês inválido (use AAAA-MM).");
  const cats = new Map((opts.categories ?? []).map((c) => [c.id, c]));
  const ccs = new Map((opts.costCenters ?? []).map((c) => [c.id, c]));
  const groups: Record<DreGroup, number> = { gross_revenue: 0, financial_income: 0, deduction: 0, cost: 0, operating_expense: 0, financial_expense: 0 };
  const byCat = new Map<string, DreCategoryLine>();
  const byCc = new Map<string, DreCostCenterLine>();

  for (const t of titles) {
    const cents = titleAmountInMonth(t, opts.month, opts.regime);
    if (!cents) continue;
    const cat = t.categoryId ? cats.get(t.categoryId) : undefined;
    // Categoria do tipo errado (ex.: despesa num título a receber) cai no grupo padrão do título.
    const group = cat && isRevenueGroup(cat.group) === (t.kind === "receivable") ? cat.group : defaultGroup(t.kind);
    const kind = t.kind === "receivable" ? "revenue" : "expense";
    groups[group] += cents;

    const catKey = `${kind}:${cat && cat.group === group ? cat.id : ""}`;
    const line = byCat.get(catKey) ?? { categoryId: cat && cat.group === group ? cat.id : null, name: cat && cat.group === group ? cat.name : "Sem categoria", kind, group, cents: 0 };
    line.cents += cents;
    byCat.set(catKey, line);

    const cc = t.costCenterId ? ccs.get(t.costCenterId) : undefined;
    const ccKey = cc ? cc.id : "";
    const ccLine = byCc.get(ccKey) ?? { costCenterId: cc ? cc.id : null, name: cc ? cc.name : "Sem centro de custo", revenueCents: 0, expenseCents: 0, resultCents: 0 };
    if (kind === "revenue") ccLine.revenueCents += cents;
    else ccLine.expenseCents += cents;
    ccLine.resultCents = ccLine.revenueCents - ccLine.expenseCents;
    byCc.set(ccKey, ccLine);
  }

  const revenue = groups.gross_revenue + groups.financial_income;
  const expense = groups.deduction + groups.cost + groups.operating_expense + groups.financial_expense;
  const netRevenue = groups.gross_revenue - groups.deduction;
  const grossProfit = netRevenue - groups.cost;
  const operatingResult = grossProfit - groups.operating_expense;
  const netResult = operatingResult + groups.financial_income - groups.financial_expense;

  // Ordem estável: receitas antes de despesas, maior valor primeiro, depois nome.
  const byCategory = [...byCat.values()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "revenue" ? -1 : 1) || b.cents - a.cents || cmp(a.name, b.name));
  const byCostCenter = [...byCc.values()].sort((a, b) => (a.costCenterId === null ? 1 : 0) - (b.costCenterId === null ? 1 : 0) || cmp(a.name, b.name));

  return {
    month: opts.month,
    regime: opts.regime,
    revenueCents: revenue,
    expenseCents: expense,
    resultCents: revenue - expense,
    grossRevenueCents: groups.gross_revenue,
    deductionsCents: groups.deduction,
    netRevenueCents: netRevenue,
    costsCents: groups.cost,
    grossProfitCents: grossProfit,
    operatingExpensesCents: groups.operating_expense,
    operatingResultCents: operatingResult,
    financialIncomeCents: groups.financial_income,
    financialExpensesCents: groups.financial_expense,
    netResultCents: netResult,
    byCategory,
    byCostCenter,
  };
}
