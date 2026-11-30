import type { Queryable } from "@/lib/db/types";
import { addDaysToDateString } from "@/lib/time";
import type { CashflowEvent } from "../finance/engine";
import { previousMonths, type CardOpen, type CategorySpend, type DocumentDue, type GoalSaved } from "./detectors";

/**
 * Carregadores de dados para os detectores. Sempre filtram por workspace E titular (owner_id):
 * funcionam tanto sob RLS (db.asUser) quanto em jobs com service role, sem nunca ler dados de
 * outro usuário. Só leitura.
 */
export interface Scope {
  workspaceId: string;
  ownerId: string;
}

/** Saldo realizado do titular: abertura das contas + efeito dos lançamentos pagos/conciliados (mesma regra de planning.realizedBalance). */
export async function loadOwnerBalance(q: Queryable, s: Scope): Promise<{ balanceCents: number; accounts: number; transactions: number }> {
  const [row] = await q.query<{ balance: number; accounts: number; txs: number }>(
    `select (
        coalesce((select sum(opening_balance_cents) from financial_accounts where workspace_id = $1 and owner_id = $2 and archived_at is null), 0)
      + coalesce((select sum(case
          when kind in ('income', 'refund') then amount_cents
          when kind = 'expense' and card_id is null then -amount_cents
          when kind = 'card_payment' then -amount_cents
          else 0 end)
        from transactions where workspace_id = $1 and owner_id = $2 and deleted_at is null and status in ('paid', 'reconciled')), 0)
     )::bigint as balance,
     (select count(*) from financial_accounts where workspace_id = $1 and owner_id = $2 and archived_at is null)::int as accounts,
     (select count(*) from transactions where workspace_id = $1 and owner_id = $2 and deleted_at is null)::int as txs`,
    [s.workspaceId, s.ownerId],
  );
  return { balanceCents: row.balance, accounts: row.accounts, transactions: row.txs };
}

/** Despesas realizadas por categoria e mês: 3 meses civis anteriores + mês corrente até `today`. */
export async function loadCategorySpend(q: Queryable, s: Scope, today: string): Promise<CategorySpend[]> {
  const from = `${previousMonths(today, 3)[0]}-01`;
  const rows = await q.query<{ category_key: string; category_name: string; month: string; total: number }>(
    `select coalesce(t.category_id::text, 'none') as category_key, coalesce(c.name, 'Sem categoria') as category_name,
       to_char(t.occurred_on, 'YYYY-MM') as month, sum(t.amount_cents)::bigint as total
     from transactions t left join categories c on c.id = t.category_id
     where t.workspace_id = $1 and t.owner_id = $2 and t.deleted_at is null and t.kind = 'expense'
       and t.status in ('paid', 'reconciled') and t.occurred_on >= $3::date and t.occurred_on <= $4::date
     group by 1, 2, 3`,
    [s.workspaceId, s.ownerId, from, today],
  );
  const map = new Map<string, CategorySpend>();
  for (const r of rows) {
    const c = map.get(r.category_key) ?? { categoryKey: r.category_key, categoryName: r.category_name, byMonth: {} };
    c.byMonth[r.month] = r.total;
    map.set(r.category_key, c);
  }
  return [...map.values()];
}

/** Cartões do titular com o saldo em aberto de cada fatura não paga (total das compras − estornos − pago). */
export async function loadCards(q: Queryable, s: Scope): Promise<CardOpen[]> {
  const rows = await q.query<{ id: string; name: string; limit_cents: number; open_cents: number | null }>(
    `select c.id, c.name, c.limit_cents,
       (coalesce((select sum(case when t.kind = 'expense' then t.amount_cents when t.kind = 'refund' then -t.amount_cents else 0 end)
                  from transactions t where t.card_bill_id = b.id and t.deleted_at is null and t.status not in ('cancelled', 'reversed')), 0)
        - b.paid_cents)::bigint as open_cents
     from credit_cards c left join credit_card_bills b on b.card_id = c.id and b.status <> 'paid'
     where c.workspace_id = $1 and c.owner_id = $2 and c.archived_at is null
     order by c.name`,
    [s.workspaceId, s.ownerId],
  );
  const map = new Map<string, CardOpen>();
  for (const r of rows) {
    const c = map.get(r.id) ?? { id: r.id, name: r.name, limitCents: r.limit_cents, openBillsCents: [] };
    if (r.open_cents !== null && r.open_cents > 0) c.openBillsCents.push(r.open_cents);
    map.set(r.id, c);
  }
  return [...map.values()];
}

export async function loadExpiringDocuments(q: Queryable, s: Scope, today: string, maxDays: number): Promise<DocumentDue[]> {
  const rows = await q.query<{ id: string; file_name: string; kind: string; expires_on: string }>(
    `select id, file_name, kind, expires_on from documents
     where workspace_id = $1 and owner_id = $2 and deleted_at is null and expires_on between $3::date and $4::date
     order by expires_on limit 200`,
    [s.workspaceId, s.ownerId, today, addDaysToDateString(today, maxDays)],
  );
  return rows.map((r) => ({ id: r.id, fileName: r.file_name, kind: r.kind, expiresOn: r.expires_on }));
}

export async function loadGoals(q: Queryable, s: Scope): Promise<GoalSaved[]> {
  const rows = await q.query<{ id: string; name: string; target_cents: number; saved_cents: number }>(
    `select g.id, g.name, g.target_cents,
       coalesce((select sum(c.amount_cents) from goal_contributions c where c.goal_id = g.id), 0)::bigint as saved_cents
     from goals g where g.workspace_id = $1 and g.owner_id = $2 and g.status in ('active', 'achieved') order by g.created_at`,
    [s.workspaceId, s.ownerId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, targetCents: r.target_cents, savedCents: r.saved_cents }));
}

/** Eventos futuros conhecidos do titular para projectCashflow: pendentes fora do cartão + faturas abertas. */
export async function loadCashflowEvents(q: Queryable, s: Scope, today: string, days: number): Promise<CashflowEvent[]> {
  const until = addDaysToDateString(today, days);
  const pending = await q.query<{ kind: string; amount_cents: number; date: string; description: string }>(
    `select kind, amount_cents, coalesce(due_on, occurred_on) as date, description from transactions
     where workspace_id = $1 and owner_id = $2 and deleted_at is null and status in ('pending', 'projected') and card_id is null
       and coalesce(due_on, occurred_on) between $3::date and $4::date and kind in ('income', 'expense')`,
    [s.workspaceId, s.ownerId, today, until],
  );
  const bills = await q.query<{ due_date: string; reference: string; name: string; open_cents: number }>(
    `select b.due_date, b.reference, c.name,
       (coalesce((select sum(case when t.kind = 'expense' then t.amount_cents when t.kind = 'refund' then -t.amount_cents else 0 end)
                  from transactions t where t.card_bill_id = b.id and t.deleted_at is null and t.status not in ('cancelled', 'reversed')), 0) - b.paid_cents)::bigint as open_cents
     from credit_card_bills b join credit_cards c on c.id = b.card_id
     where b.workspace_id = $1 and b.owner_id = $2 and b.status <> 'paid' and b.due_date between $3::date and $4::date`,
    [s.workspaceId, s.ownerId, today, until],
  );
  return [
    ...pending.map((p) => ({ date: p.date, deltaCents: p.kind === "income" ? p.amount_cents : -p.amount_cents, label: p.description, source: "pending" as const })),
    ...bills.filter((b) => b.open_cents > 0).map((b) => ({ date: b.due_date, deltaCents: -b.open_cents, label: `Fatura ${b.name} ${b.reference}`, source: "card_bill" as const })),
  ];
}

export async function loadRecurringPriceChanges(q: Queryable, s: Scope, minPct: number) {
  return q.query<{ id: string; label: string; last_cents: number; average_cents: number; last_date: string; price_change_pct: number }>(
    `select id, label, last_cents, average_cents, last_date, price_change_pct::float8 as price_change_pct from recurring_candidates
     where workspace_id = $1 and owner_id = $2 and status in ('suggested', 'confirmed') and price_change_pct >= $3
     order by price_change_pct desc limit 20`,
    [s.workspaceId, s.ownerId, minPct],
  );
}
