import type { Queryable } from "@/lib/db/types";
import { addDaysToDateString, localDateString, localParts, zonedToUtc } from "@/lib/time";
import {
  cardLimitUsage, documentsExpiring, goalsReached, lowBalance, monthOf, spendingAboveAverage, type Calculation,
} from "../insights/detectors";
import { loadCards, loadCategorySpend, loadExpiringDocuments, loadGoals, loadOwnerBalance, type Scope } from "../insights/data";
import type { EventFields, Trigger } from "./dsl";

/**
 * Gatilhos do motor genérico (AUT-02) e os novos gatilhos de negócio (AUT-03). Cada gatilho produz
 * eventos com chave estável (idempotência por regra+evento) e campos usados nas condições/modelos.
 * Somente leitura; sempre restrito ao titular da regra no workspace da regra.
 *
 * Chaves de evento (uma execução por chave):
 *  schedule.*            sched:<data local>
 *  transaction.created   tx:<id>
 *  task.overdue          task:<id>:<prazo ISO>     (prazo alterado ⇒ novo evento)
 *  document.expiring     doc:<id>:<vencimento>
 *  balance.below         balance:<data local>      (no máximo um aviso por dia)
 *  spending.above_average spend:<categoria>:<mês>  (um aviso por categoria por mês)
 *  card.limit_usage      card:<id>:<mês>           (um aviso por cartão por mês)
 *  goal.reached          goal:<id>                 (uma vez por meta)
 */
export interface TriggerEvent {
  key: string;
  fields: EventFields;
  /** Recurso de origem do evento, quando ele pode ter sido criado por uma automação (anti-loop). */
  resource?: { type: "task"; id: string };
  calculation?: Calculation<unknown>;
}

export interface TriggerContext {
  scope: Scope;
  timezone: string;
  now: Date;
  /** Início da janela de eventos incrementais (transações criadas depois disto). */
  since: Date;
}

/** Varredura dos gatilhos de evento a cada 15 minutos (idempotência evita repetição). */
export const EVENT_SWEEP_MINUTES = 15;

export function isScheduleTrigger(t: Trigger): t is Extract<Trigger, { type: "schedule.daily" | "schedule.weekly" }> {
  return t.type === "schedule.daily" || t.type === "schedule.weekly";
}

/** Próximo disparo: horário local (DST-safe) para agendados; varredura periódica para eventos. */
export function nextFlowRun(trigger: Trigger, tz: string, after: Date): Date {
  if (!isScheduleTrigger(trigger)) return new Date(after.getTime() + EVENT_SWEEP_MINUTES * 60_000);
  let date = localDateString(after, tz);
  for (let i = 0; i < 9; i++) {
    const candidate = zonedToUtc(date, trigger.time, tz);
    const weekdayOk = trigger.type !== "schedule.weekly" || localParts(candidate, tz).weekday === trigger.weekday;
    if (candidate > after && weekdayOk) return candidate;
    date = addDaysToDateString(date, 1);
  }
  throw new Error("agenda de automação inválida");
}

async function taskCounts(q: Queryable, s: Scope, now: Date) {
  const [r] = await q.query<{ open: number; overdue: number }>(
    `select count(*) filter (where completed_at is null)::int as open,
            count(*) filter (where completed_at is null and due_at < $3)::int as overdue
     from tasks where workspace_id = $1 and owner_id = $2`,
    [s.workspaceId, s.ownerId, now],
  );
  return r;
}

export async function collectEvents(q: Queryable, trigger: Trigger, c: TriggerContext): Promise<TriggerEvent[]> {
  const { scope: s, timezone: tz, now } = c;
  const today = localDateString(now, tz);
  switch (trigger.type) {
    case "schedule.daily":
    case "schedule.weekly": {
      const counts = await taskCounts(q, s, now);
      const bal = await loadOwnerBalance(q, s);
      return [{
        key: `sched:${today}`,
        fields: { date: today, weekday: localParts(now, tz).weekday, openTasks: counts.open, overdueTasks: counts.overdue, balanceCents: bal.balanceCents },
      }];
    }
    case "transaction.created": {
      const rows = await q.query<{ id: string; kind: string; amount_cents: number; description: string; category: string | null; payment_method: string | null }>(
        `select t.id, t.kind, t.amount_cents, t.description, c.name as category, t.payment_method
         from transactions t left join categories c on c.id = t.category_id
         where t.workspace_id = $1 and t.owner_id = $2 and t.deleted_at is null and t.created_at > $3 and t.created_at <= $4
         order by t.created_at limit 100`,
        [s.workspaceId, s.ownerId, c.since, now],
      );
      return rows.map((r) => ({
        key: `tx:${r.id}`,
        fields: { kind: r.kind, amountCents: r.amount_cents, description: r.description, category: r.category ?? "Sem categoria", paymentMethod: r.payment_method ?? "" },
      }));
    }
    case "task.overdue": {
      const rows = await q.query<{ id: string; title: string; priority: string; due_at: Date }>(
        `select id, title, priority, due_at from tasks
         where workspace_id = $1 and owner_id = $2 and completed_at is null and due_at < $3 order by due_at limit 50`,
        [s.workspaceId, s.ownerId, now],
      );
      return rows.map((r) => {
        const due = new Date(r.due_at);
        return {
          key: `task:${r.id}:${due.toISOString()}`,
          resource: { type: "task" as const, id: r.id },
          fields: { title: r.title, priority: r.priority, daysOverdue: Math.floor((now.getTime() - due.getTime()) / 86_400_000) },
        };
      });
    }
    case "document.expiring": {
      const docs = await loadExpiringDocuments(q, s, today, trigger.daysBefore);
      const calc = documentsExpiring(docs, today, trigger.daysBefore);
      return calc.result.map((d) => ({
        key: `doc:${d.id}:${d.expiresOn}`,
        fields: { fileName: d.fileName, docKind: d.kind, daysLeft: d.daysLeft, expiresOn: d.expiresOn },
        calculation: { ...calc, result: d },
      }));
    }
    case "balance.below": {
      const bal = await loadOwnerBalance(q, s);
      // Sem conta nem lançamento não há saldo conhecido: não dispara (não inventa saldo zero).
      if (!bal.accounts && !bal.transactions) return [];
      const calc = lowBalance(bal.balanceCents, trigger.thresholdCents);
      if (!calc.result.below) return [];
      return [{
        key: `balance:${today}`,
        fields: { balanceCents: bal.balanceCents, thresholdCents: trigger.thresholdCents, gapCents: calc.result.gapCents },
        calculation: calc,
      }];
    }
    case "spending.above_average": {
      const calc = spendingAboveAverage(await loadCategorySpend(q, s, today), today, trigger.thresholdPct);
      return calc.result.map((a) => ({
        key: `spend:${a.categoryKey}:${a.month}`,
        fields: { category: a.categoryName, currentCents: a.currentCents, averageCents: a.averageCents, increasePct: a.increasePct, monthsWithData: a.monthsWithData },
        calculation: { ...calc, result: a },
      }));
    }
    case "card.limit_usage": {
      const calc = cardLimitUsage(await loadCards(q, s), trigger.thresholdPct);
      return calc.result.map((a) => ({
        key: `card:${a.id}:${monthOf(today)}`,
        fields: { card: a.name, limitCents: a.limitCents, usedCents: a.usedCents, usagePct: a.usagePct },
        calculation: { ...calc, result: a },
      }));
    }
    case "goal.reached": {
      const calc = goalsReached(await loadGoals(q, s), today);
      return calc.result.map((g) => ({
        key: `goal:${g.id}`,
        fields: { goal: g.name, targetCents: g.targetCents, savedCents: g.savedCents },
        calculation: { ...calc, result: g },
      }));
    }
  }
}
