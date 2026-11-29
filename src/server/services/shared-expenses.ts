import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import { balancesFrom, splitExpense, suggestSettlements, type SettlementLine, type SplitRule } from "../finance/split";

export interface SharedExpenseInput {
  description: string;
  amountCents: number;
  spentOn?: string;
  rule: SplitRule;
  transactionId?: string | null;
  idempotencyKey?: string;
}

function dbError(e: unknown): never {
  const msg = e instanceof Error ? e.message : "";
  if (/Sem permissão|apenas despesas que você pagou/.test(msg)) throw new DomainError("forbidden", msg.replace(/^.*?(Sem permissão|Registre)/, "$1"));
  if (/membro do workspace|somar|Divisão inválida|Lançamento vinculado/.test(msg)) throw new DomainError("invalid", msg);
  throw e;
}

/** Registra despesa paga pelo usuário atual e dividida entre membros (divisão calculada aqui, conferida no banco). */
export async function registerSharedExpense(deps: ServiceDeps, input: SharedExpenseInput): Promise<{ id: string; created: boolean }> {
  const { q, ctx } = deps;
  const description = input.description.trim();
  if (!description || description.length > 200) throw new DomainError("invalid", "Descrição obrigatória (até 200 caracteres).");
  const spentOn = input.spentOn ?? localDateString(ctx.now, ctx.timezone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) throw new DomainError("invalid", "Data inválida.");
  let shares;
  try {
    shares = splitExpense(input.amountCents, input.rule);
  } catch (e) {
    throw new DomainError("invalid", e instanceof Error ? e.message : "Divisão inválida.");
  }
  try {
    const [r] = await q.query<{ expense_id: string; created: boolean }>(
      "select * from public.register_shared_expense($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [ctx.workspaceId, ctx.userId, description, input.amountCents, spentOn, input.rule.mode, JSON.stringify(shares), input.transactionId ?? null, input.idempotencyKey ?? null],
    );
    return { id: r.expense_id, created: r.created };
  } catch (e) {
    dbError(e);
  }
}

export interface SharedExpenseRow {
  id: string;
  description: string;
  amount_cents: number;
  spent_on: string;
  paid_by: string;
  split_mode: string;
  my_share_cents: number | null;
  participants: number;
  can_delete: boolean;
}

export async function listSharedExpenses({ q, ctx }: ServiceDeps, limit = 100): Promise<SharedExpenseRow[]> {
  return q.query<SharedExpenseRow>(
    `select e.id, e.description, e.amount_cents, to_char(e.spent_on, 'YYYY-MM-DD') as spent_on, e.paid_by, e.split_mode,
       (select s.amount_cents from shared_expense_shares s where s.expense_id = e.id and s.user_id = $2) as my_share_cents,
       (select count(*)::int from shared_expense_shares s where s.expense_id = e.id) as participants,
       (e.created_by = $2 or e.paid_by = $2) as can_delete
     from shared_expenses e where e.workspace_id = $1 and e.deleted_at is null order by e.spent_on desc, e.created_at desc limit $3`,
    [ctx.workspaceId, ctx.userId, limit],
  );
}

export async function deleteSharedExpense({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("update shared_expenses set deleted_at = now() where id = $1 and workspace_id = $2 and deleted_at is null returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

/**
 * Saldos do ponto de vista do usuário: só despesas e acertos em que ele participa (privacidade entre membros).
 * Retorna o quanto cada outra pessoa deve a ele (positivo) ou ele deve a ela (negativo), e acertos sugeridos.
 */
export async function myBalances({ q, ctx }: ServiceDeps) {
  const shares = await q.query<{ expense_id: string; paid_by: string; user_id: string; amount_cents: number }>(
    `select s.expense_id, e.paid_by, s.user_id, s.amount_cents from shared_expense_shares s
     join shared_expenses e on e.id = s.expense_id where e.workspace_id = $1 and e.deleted_at is null`,
    [ctx.workspaceId],
  );
  const settled = await q.query<{ from_user: string; to_user: string; amount_cents: number }>(
    "select from_user, to_user, amount_cents from settlements where workspace_id = $1 and confirmed_at is not null",
    [ctx.workspaceId],
  );
  // Visão par-a-par: só relações que envolvem o usuário (não revela dívidas entre terceiros).
  const pair: Record<string, number> = {};
  for (const s of shares) {
    const amount = Number(s.amount_cents);
    if (s.paid_by === ctx.userId && s.user_id !== ctx.userId) pair[s.user_id] = (pair[s.user_id] ?? 0) + amount;
    if (s.user_id === ctx.userId && s.paid_by !== ctx.userId) pair[s.paid_by] = (pair[s.paid_by] ?? 0) - amount;
  }
  for (const s of settled) {
    const amount = Number(s.amount_cents);
    if (s.from_user === ctx.userId) pair[s.to_user] = (pair[s.to_user] ?? 0) + amount;
    if (s.to_user === ctx.userId) pair[s.from_user] = (pair[s.from_user] ?? 0) - amount;
  }
  const people = Object.entries(pair).filter(([, v]) => v !== 0).map(([userId, cents]) => ({ userId, cents }))
    .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || (a.userId < b.userId ? -1 : 1));
  const net = people.reduce((t, p) => t + p.cents, 0);
  // Acerto direto por pessoa (cada relação par-a-par se resolve com um pagamento).
  const suggestions: SettlementLine[] = people.map((p) => (p.cents < 0 ? { from: ctx.userId, to: p.userId, cents: -p.cents } : { from: p.userId, to: ctx.userId, cents: p.cents }));
  return { people, netCents: net, suggestions };
}

/**
 * Plano mínimo de acertos para o grupo inteiro — só para quem administra o workspace (vê o agregado).
 * Usa todas as despesas visíveis ao administrador por RLS.
 */
export async function groupSettlementPlan({ q, ctx }: ServiceDeps) {
  const rows = await q.query<{ expense_id: string; paid_by: string; user_id: string; amount_cents: number }>(
    `select s.expense_id, e.paid_by, s.user_id, s.amount_cents from shared_expense_shares s
     join shared_expenses e on e.id = s.expense_id where e.workspace_id = $1 and e.deleted_at is null`,
    [ctx.workspaceId],
  );
  const byExpense = new Map<string, { paidBy: string; shares: { userId: string; cents: number }[] }>();
  for (const r of rows) {
    const e = byExpense.get(r.expense_id) ?? { paidBy: r.paid_by, shares: [] };
    e.shares.push({ userId: r.user_id, cents: Number(r.amount_cents) });
    byExpense.set(r.expense_id, e);
  }
  const settled = await q.query<{ from_user: string; to_user: string; amount_cents: number }>(
    "select from_user, to_user, amount_cents from settlements where workspace_id = $1 and confirmed_at is not null", [ctx.workspaceId],
  );
  const balances = balancesFrom([...byExpense.values()], settled.map((s) => ({ from: s.from_user, to: s.to_user, cents: Number(s.amount_cents) })));
  return { balances, plan: suggestSettlements(balances) };
}

export async function recordSettlement(deps: ServiceDeps, toUser: string, amountCents: number, note?: string) {
  const { q, ctx } = deps;
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new DomainError("invalid", "Valor inválido.");
  if (toUser === ctx.userId) throw new DomainError("invalid", "Escolha outra pessoa.");
  try {
    const [r] = await q.query<{ id: string }>(
      "insert into settlements (workspace_id, from_user, to_user, amount_cents, settled_on, note, created_by) values ($1, $2, $3, $4, $5, $6, $2) returning id",
      [ctx.workspaceId, ctx.userId, toUser, amountCents, localDateString(ctx.now, ctx.timezone), note?.trim().slice(0, 200) || null],
    );
    return r.id; // aviso a quem recebe: trigger settlements_notify
  } catch (e) {
    if (e instanceof Error && /row-level security/.test(e.message)) throw new DomainError("forbidden", "Pessoa não é membro deste workspace ou sem permissão.");
    throw e;
  }
}

export async function confirmSettlement({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("update settlements set confirmed_at = now() where id = $1 and workspace_id = $2 and to_user = $3 and confirmed_at is null returning id", [id, ctx.workspaceId, ctx.userId]);
  return rows.length > 0;
}

export async function listSettlements({ q, ctx }: ServiceDeps) {
  return q.query<{ id: string; from_user: string; to_user: string; amount_cents: number; settled_on: string; note: string | null; confirmed_at: Date | null }>(
    `select id, from_user, to_user, amount_cents, to_char(settled_on, 'YYYY-MM-DD') as settled_on, note, confirmed_at
     from settlements where workspace_id = $1 order by created_at desc limit 50`,
    [ctx.workspaceId],
  );
}
