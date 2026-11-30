import type { Queryable } from "@/lib/db/types";
import { formatCents } from "@/lib/money";
import {
  cardLimitUsage, documentsExpiring, goalsReached, lowBalance, monthOf, projectedNegative, spendingAboveAverage, spendingConfidence,
  type Calculation, type CardOpen, type CategorySpend, type DocumentDue, type GoalSaved,
} from "./detectors";
import {
  loadCards, loadCashflowEvents, loadCategorySpend, loadExpiringDocuments, loadGoals, loadOwnerBalance, loadRecurringPriceChanges, type Scope,
} from "./data";
import type { CashflowEvent } from "../finance/engine";

/**
 * Gerador determinístico do feed de insights (INS-01). Cada insight traz título e explicação em PT-BR
 * montados a partir de valores CALCULADOS pelo motor financeiro, e `source` com regra, fórmula,
 * entradas e resultado — a origem é rastreável e reproduzível. Nenhuma IA gera números aqui.
 */
export type InsightKind = "low_balance" | "spending_above_average" | "card_limit_usage" | "document_expiring" | "goal_reached" | "recurring_price_change";

export interface InsightDraft {
  kind: InsightKind;
  /** Chave do período/objeto para dedupe (ex.: "2026-11:<categoria>"). */
  periodKey: string;
  title: string;
  explanation: string;
  confidence: number;
  severity: "info" | "warning" | "critical" | "positive";
  source: Calculation<unknown> & { computedAt: string; origin: string };
}

export interface InsightInputs {
  today: string;
  now: Date;
  balance: { balanceCents: number; accounts: number; transactions: number };
  cashflowEvents: CashflowEvent[];
  categorySpend: CategorySpend[];
  cards: CardOpen[];
  documents: DocumentDue[];
  goals: GoalSaved[];
  priceChanges: { id: string; label: string; last_cents: number; average_cents: number; last_date: string; price_change_pct: number }[];
}

export const INSIGHT_SETTINGS = {
  spendingThresholdPct: 30,
  cardThresholdPct: 80,
  documentDaysBefore: 30,
  priceChangeMinPct: 10,
  cashflowDays: 30,
} as const;

const pct = (n: number) => `${String(n).replace(".", ",")}%`;

/** Função pura: entradas carregadas ⇒ rascunhos de insight. */
export function buildInsights(i: InsightInputs): InsightDraft[] {
  const out: InsightDraft[] = [];
  const computedAt = i.now.toISOString();
  const month = monthOf(i.today);

  // Saldo projetado negativo (só quando há dados financeiros registrados).
  if (i.balance.accounts || i.balance.transactions) {
    const calc = projectedNegative(i.balance.balanceCents, i.today, i.cashflowEvents, INSIGHT_SETTINGS.cashflowDays);
    if (calc.result.negative) {
      out.push({
        kind: "low_balance",
        periodKey: `${month}:projected`,
        title: "Saldo pode ficar negativo",
        explanation: `Com o saldo atual de ${formatCents(i.balance.balanceCents)} e os lançamentos e faturas já registrados, o saldo projetado chega a ${formatCents(calc.result.lowestBalanceCents)} em ${calc.result.lowestDate}. A projeção não inclui gastos ainda não lançados.`,
        confidence: 0.8,
        severity: "critical",
        source: { ...calc, computedAt, origin: "finance.projectCashflow" },
      });
    } else if (i.balance.balanceCents < 0) {
      const low = lowBalance(i.balance.balanceCents, 0);
      out.push({
        kind: "low_balance",
        periodKey: `${month}:current`,
        title: "Saldo realizado negativo",
        explanation: `O saldo das suas contas registradas está em ${formatCents(i.balance.balanceCents)}.`,
        confidence: 0.9,
        severity: "critical",
        source: { ...low, computedAt, origin: "finance.realizedBalance" },
      });
    }
  }

  const spend = spendingAboveAverage(i.categorySpend, i.today, INSIGHT_SETTINGS.spendingThresholdPct);
  for (const a of spend.result) {
    out.push({
      kind: "spending_above_average",
      periodKey: `${a.month}:${a.categoryKey}`,
      title: `Gasto com ${a.categoryName} acima do padrão`,
      explanation: `Em ${a.month} você já gastou ${formatCents(a.currentCents)} com ${a.categoryName}, ${pct(a.increasePct)} acima da média mensal de ${formatCents(a.averageCents)} dos meses ${a.baseMonths.join(", ")}.`,
      confidence: spendingConfidence(a.monthsWithData),
      severity: "warning",
      source: { ...spend, result: a, computedAt, origin: "insights.spendingAboveAverage" },
    });
  }

  const cards = cardLimitUsage(i.cards, INSIGHT_SETTINGS.cardThresholdPct);
  for (const c of cards.result) {
    out.push({
      kind: "card_limit_usage",
      periodKey: `${month}:${c.id}`,
      title: `${c.name}: ${pct(c.usagePct)} do limite usado`,
      explanation: `As faturas em aberto somam ${formatCents(c.usedCents)} de um limite de ${formatCents(c.limitCents)}.`,
      confidence: 0.95,
      severity: c.usagePct >= 100 ? "critical" : "warning",
      source: { ...cards, result: c, computedAt, origin: "finance.cardLimit" },
    });
  }

  const docs = documentsExpiring(i.documents, i.today, INSIGHT_SETTINGS.documentDaysBefore);
  for (const d of docs.result) {
    out.push({
      kind: "document_expiring",
      periodKey: `${d.id}:${d.expiresOn}`,
      title: `Documento vence em ${d.daysLeft === 0 ? "hoje" : `${d.daysLeft} dia(s)`}`,
      explanation: `“${d.fileName}” tem vencimento em ${d.expiresOn}.`,
      confidence: 1,
      severity: d.daysLeft <= 7 ? "warning" : "info",
      source: { ...docs, result: d, computedAt, origin: "documents.expires_on" },
    });
  }

  const goals = goalsReached(i.goals, i.today);
  for (const g of goals.result) {
    out.push({
      kind: "goal_reached",
      periodKey: g.id,
      title: `Meta atingida: ${g.name}`,
      explanation: `Você guardou ${formatCents(g.savedCents)} de um objetivo de ${formatCents(g.targetCents)}.`,
      confidence: 1,
      severity: "positive",
      source: { ...goals, result: g, computedAt, origin: "finance.goalProgress" },
    });
  }

  for (const p of i.priceChanges) {
    out.push({
      kind: "recurring_price_change",
      periodKey: `${p.id}:${p.last_date}`,
      title: `${p.label} ficou mais cara`,
      explanation: `A última cobrança foi ${formatCents(p.last_cents)}, ${pct(p.price_change_pct)} acima da anterior (média ${formatCents(p.average_cents)}).`,
      confidence: 0.7,
      severity: "info",
      source: {
        rule: "recurring.price_change",
        formula: "(última cobrança − penúltima) ÷ penúltima × 100 ≥ " + INSIGHT_SETTINGS.priceChangeMinPct + "% (detectRecurring)",
        inputs: { label: p.label, lastCents: p.last_cents, averageCents: p.average_cents, lastDate: p.last_date },
        result: { priceChangePct: p.price_change_pct },
        computedAt,
        origin: "finance.detectRecurring",
      },
    });
  }
  return out;
}

export async function loadInsightInputs(q: Queryable, s: Scope, today: string, now: Date): Promise<InsightInputs> {
  return {
    today,
    now,
    balance: await loadOwnerBalance(q, s),
    cashflowEvents: await loadCashflowEvents(q, s, today, INSIGHT_SETTINGS.cashflowDays),
    categorySpend: await loadCategorySpend(q, s, today),
    cards: await loadCards(q, s),
    documents: await loadExpiringDocuments(q, s, today, INSIGHT_SETTINGS.documentDaysBefore),
    goals: await loadGoals(q, s),
    priceChanges: await loadRecurringPriceChanges(q, s, INSIGHT_SETTINGS.priceChangeMinPct),
  };
}
