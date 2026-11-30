/**
 * Detectores determinísticos (sem I/O) compartilhados pelos gatilhos de automação (AUT-03) e pelo
 * feed de insights (INS-01). Valores em centavos inteiros; datas locais "YYYY-MM-DD".
 * Toda regra aqui é documentada e reproduzível: o resultado inclui as entradas e a fórmula usadas.
 */
import { cardLimit, goalProgress, projectCashflow, type CashflowEvent } from "../finance/engine";

export interface Calculation<T> {
  rule: string;
  formula: string;
  inputs: Record<string, unknown>;
  result: T;
}

// ---------------------------------------------------------------- Períodos

/** "YYYY-MM" do mês de uma data local. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** Os N meses civis completos anteriores ao mês de `date` (mais antigo primeiro). */
export function previousMonths(date: string, n: number): string[] {
  const [y, m] = date.split("-").map(Number);
  const out: string[] = [];
  for (let i = n; i >= 1; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

export function daysBetween(from: string, to: string): number {
  const d = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((d(to) - d(from)) / 86_400_000);
}

// ---------------------------------------------------------------- Saldo baixo

/** Saldo realizado abaixo de um piso informado pelo usuário. */
export function lowBalance(balanceCents: number, thresholdCents: number): Calculation<{ below: boolean; gapCents: number }> {
  return {
    rule: "balance.below",
    formula: "saldo realizado (abertura das contas + lançamentos pagos) < limite informado",
    inputs: { balanceCents, thresholdCents },
    result: { below: balanceCents < thresholdCents, gapCents: thresholdCents - balanceCents },
  };
}

/** Saldo projetado (30 dias, via projectCashflow) fica negativo em algum dia. */
export function projectedNegative(startBalanceCents: number, today: string, events: CashflowEvent[], days = 30) {
  const p = projectCashflow(startBalanceCents, today, days, events);
  return {
    rule: "cashflow.projected_negative",
    formula: `menor saldo projetado nos próximos ${days} dias < 0 (saldo atual + pendentes + faturas abertas)`,
    inputs: { startBalanceCents, today, days, eventCount: events.length },
    result: { negative: p.lowest.balanceCents < 0, lowestDate: p.lowest.date, lowestBalanceCents: p.lowest.balanceCents, assumptions: p.assumptions },
  } satisfies Calculation<unknown>;
}

// ---------------------------------------------------------------- Gasto acima do padrão

export interface CategorySpend {
  categoryKey: string;
  categoryName: string;
  /** Total realizado por mês "YYYY-MM" (despesas pagas/conciliadas). */
  byMonth: Record<string, number>;
}

export interface SpendingAlert {
  categoryKey: string;
  categoryName: string;
  month: string;
  currentCents: number;
  averageCents: number;
  increasePct: number;
  monthsWithData: number;
  baseMonths: string[];
}

/**
 * Regra documentada: o gasto do mês corrente ATÉ HOJE em uma categoria é comparado com a MÉDIA
 * MENSAL dos 3 meses civis completos anteriores (meses sem gasto contam como zero).
 * Dispara quando a média é > 0 e atual > média × (1 + limiar%). Arredondamento: média arredondada
 * ao centavo; percentual com 1 casa decimal.
 */
export function spendingAboveAverage(categories: CategorySpend[], today: string, thresholdPct: number): Calculation<SpendingAlert[]> {
  const month = monthOf(today);
  const base = previousMonths(today, 3);
  const alerts: SpendingAlert[] = [];
  for (const c of categories) {
    const values = base.map((m) => c.byMonth[m] ?? 0);
    const average = Math.round(values.reduce((s, v) => s + v, 0) / base.length);
    const current = c.byMonth[month] ?? 0;
    if (average <= 0) continue;
    if (current * 100 <= average * (100 + thresholdPct)) continue;
    alerts.push({
      categoryKey: c.categoryKey,
      categoryName: c.categoryName,
      month,
      currentCents: current,
      averageCents: average,
      increasePct: Math.round(((current - average) / average) * 1000) / 10,
      monthsWithData: values.filter((v) => v > 0).length,
      baseMonths: base,
    });
  }
  return {
    rule: "spending.above_average",
    formula: `gasto do mês até hoje > média mensal de ${base.join(", ")} × (1 + ${thresholdPct}%)`,
    inputs: { today, thresholdPct, baseMonths: base, categories: categories.map((c) => ({ category: c.categoryName, byMonth: c.byMonth })) },
    result: alerts.sort((a, b) => b.increasePct - a.increasePct),
  };
}

// ---------------------------------------------------------------- Uso do limite do cartão

export interface CardOpen {
  id: string;
  name: string;
  limitCents: number;
  /** Saldo em aberto de cada fatura não paga (total − pago). */
  openBillsCents: number[];
}

export interface CardAlert {
  id: string;
  name: string;
  limitCents: number;
  usedCents: number;
  usagePct: number;
}

/** Limite usado (cardLimit do motor financeiro) ≥ limiar% do limite. Cartões sem limite são ignorados. */
export function cardLimitUsage(cards: CardOpen[], thresholdPct: number): Calculation<CardAlert[]> {
  const result: CardAlert[] = [];
  for (const c of cards) {
    if (c.limitCents <= 0) continue;
    const l = cardLimit(c.limitCents, c.openBillsCents);
    if (l.usagePct >= thresholdPct) result.push({ id: c.id, name: c.name, limitCents: c.limitCents, usedCents: l.usedCents, usagePct: l.usagePct });
  }
  return {
    rule: "card.limit_usage",
    formula: `(soma das faturas em aberto ÷ limite) × 100 ≥ ${thresholdPct}%`,
    inputs: { thresholdPct, cards: cards.map((c) => ({ card: c.name, limitCents: c.limitCents, openBillsCents: c.openBillsCents })) },
    result,
  };
}

// ---------------------------------------------------------------- Documento vencendo

export interface DocumentDue {
  id: string;
  fileName: string;
  kind: string;
  expiresOn: string;
}

/** Documentos com vencimento entre hoje e hoje + N dias (inclusive). */
export function documentsExpiring(docs: DocumentDue[], today: string, daysBefore: number): Calculation<(DocumentDue & { daysLeft: number })[]> {
  const result = docs
    .map((d) => ({ ...d, daysLeft: daysBetween(today, d.expiresOn) }))
    .filter((d) => d.daysLeft >= 0 && d.daysLeft <= daysBefore)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  return {
    rule: "document.expiring",
    formula: `0 ≤ (vencimento − hoje) ≤ ${daysBefore} dias`,
    inputs: { today, daysBefore, documents: docs.length },
    result,
  };
}

// ---------------------------------------------------------------- Meta atingida

export interface GoalSaved {
  id: string;
  name: string;
  targetCents: number;
  savedCents: number;
}

/** Meta atingida quando o guardado (soma das contribuições) ≥ objetivo (goalProgress do motor). */
export function goalsReached(goals: GoalSaved[], today: string): Calculation<(GoalSaved & { pct: number })[]> {
  const result = goals
    .map((g) => ({ ...g, ...goalProgress(g.targetCents, g.savedCents, today) }))
    .filter((g) => g.targetCents > 0 && g.remainingCents === 0)
    .map((g) => ({ id: g.id, name: g.name, targetCents: g.targetCents, savedCents: g.savedCents, pct: g.pct }));
  return {
    rule: "goal.reached",
    formula: "soma das contribuições ≥ valor objetivo",
    inputs: { today, goals: goals.map((g) => ({ goal: g.name, targetCents: g.targetCents, savedCents: g.savedCents })) },
    result,
  };
}

// ---------------------------------------------------------------- Confiança

/** Confiança do alerta de gasto: cresce com o número de meses-base com dados (1 ⇒ 0,5; 2 ⇒ 0,7; 3 ⇒ 0,9). */
export function spendingConfidence(monthsWithData: number): number {
  return monthsWithData >= 3 ? 0.9 : monthsWithData === 2 ? 0.7 : 0.5;
}
