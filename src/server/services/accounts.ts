import { randomUUID } from "node:crypto";
import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";

/**
 * Contas manuais (carteira, conta corrente, poupança, investimento) e transferência entre contas do próprio titular.
 * Saldo = saldo inicial + lançamentos realizados vinculados à conta (mesma regra de `realizedBalance`).
 * Transferência própria grava duas pernas `kind = 'transfer'` com `internal_transfer = true`: não é receita nem
 * despesa e não altera o patrimônio total, só move dinheiro entre contas.
 */
export const ACCOUNT_KINDS = ["checking", "savings", "cash", "investment", "other"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  checking: "Conta corrente", savings: "Poupança", cash: "Dinheiro/carteira", investment: "Investimento", other: "Outra",
};

export interface AccountRow {
  id: string;
  name: string;
  kind: AccountKind;
  opening_balance_cents: number;
  balance_cents: number;
  bank_linked: boolean;
  visibility: "private" | "workspace";
  owner_id: string;
}

const MAX = 100_000_000_000; // R$ 1 bilhão

export async function listAccounts({ q, ctx }: ServiceDeps): Promise<AccountRow[]> {
  const rows = await q.query<AccountRow>(
    `select f.id, f.name, f.kind, f.opening_balance_cents, f.visibility, f.owner_id,
       exists (select 1 from bank_accounts b join bank_connections c on c.id = b.connection_id
               where b.financial_account_id = f.id and c.revoked_at is null) as bank_linked,
       (f.opening_balance_cents + coalesce((select sum(case
          when t.kind in ('income', 'refund') then t.amount_cents
          when t.kind = 'expense' and t.card_id is null then -t.amount_cents
          when t.kind = 'card_payment' then -t.amount_cents
          when t.kind = 'transfer' and t.counterpart_account_id is not null then -t.amount_cents
          when t.kind = 'transfer' then t.amount_cents
          else 0 end)
        from transactions t where t.account_id = f.id and t.deleted_at is null and t.status in ('paid', 'reconciled')), 0))::bigint as balance_cents
     from financial_accounts f
     where f.workspace_id = $1 and f.archived_at is null and f.kind <> 'credit_card'
     order by f.name`,
    [ctx.workspaceId],
  );
  return rows.map((r) => ({ ...r, opening_balance_cents: Number(r.opening_balance_cents), balance_cents: Number(r.balance_cents) }));
}

export async function createAccount(
  { q, ctx }: ServiceDeps,
  input: { name: string; kind: AccountKind; openingBalanceCents: number; visibility?: "private" | "workspace" },
): Promise<string> {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new DomainError("invalid", "Nome da conta obrigatório (até 80 caracteres).");
  if (!ACCOUNT_KINDS.includes(input.kind)) throw new DomainError("invalid", "Tipo de conta inválido.");
  if (!Number.isInteger(input.openingBalanceCents) || Math.abs(input.openingBalanceCents) > MAX) throw new DomainError("invalid", "Saldo inicial inválido.");
  const dup = await q.query("select 1 from financial_accounts where workspace_id = $1 and owner_id = $2 and archived_at is null and lower(name) = lower($3)", [ctx.workspaceId, ctx.userId, name]);
  if (dup.length) throw new DomainError("conflict", "Você já tem uma conta com esse nome.");
  const [r] = await q.query<{ id: string }>(
    `insert into financial_accounts (workspace_id, owner_id, visibility, name, kind, opening_balance_cents) values ($1, $2, $3, $4, $5, $6) returning id`,
    [ctx.workspaceId, ctx.userId, input.visibility ?? "private", name, input.kind, input.openingBalanceCents],
  );
  return r.id;
}

export async function archiveAccount({ q, ctx }: ServiceDeps, id: string): Promise<void> {
  const rows = await q.query("update financial_accounts set archived_at = now() where id = $1 and workspace_id = $2 and archived_at is null returning id", [id, ctx.workspaceId]);
  if (!rows.length) throw new DomainError("not_found", "Conta não encontrada.");
}

/** Encontra conta pelo nome (sem acento, parcial) — usado pela IA ("da Nubank pra Caixa"). */
export function matchAccount<T extends { name: string }>(accounts: T[], term: string): T | null {
  const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const t = norm(term);
  if (!t) return null;
  const exact = accounts.filter((a) => norm(a.name) === t);
  if (exact.length === 1) return exact[0];
  const partial = accounts.filter((a) => norm(a.name).includes(t) || t.includes(norm(a.name)));
  return partial.length === 1 ? partial[0] : null;
}

export async function transferBetweenAccounts(
  deps: ServiceDeps,
  input: { fromId: string; toId: string; amountCents: number; occurredOn?: string; description?: string; idempotencyKey?: string },
): Promise<{ created: boolean; groupId: string }> {
  const { q, ctx } = deps;
  if (input.fromId === input.toId) throw new DomainError("invalid", "Escolha contas diferentes.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX) throw new DomainError("invalid", "Valor inválido.");
  const date = input.occurredOn ?? localDateString(ctx.now, ctx.timezone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new DomainError("invalid", "Data inválida.");
  const accounts = (await listAccounts(deps)).filter((a) => a.id === input.fromId || a.id === input.toId);
  const from = accounts.find((a) => a.id === input.fromId);
  const to = accounts.find((a) => a.id === input.toId);
  if (!from || !to) throw new DomainError("not_found", "Conta não encontrada.");
  // Conta ligada a banco conectado: a movimentação chega pelo extrato do banco; registrar à mão duplicaria.
  if (from.bank_linked || to.bank_linked) throw new DomainError("invalid", "Conta conectada ao banco: a transferência entra pela sincronização do extrato.");
  // "Transferência própria": as duas contas precisam ser do titular; dinheiro de outra pessoa é despesa/receita.
  if (from.owner_id !== ctx.userId || to.owner_id !== ctx.userId) throw new DomainError("forbidden", "Transferência própria só entre contas suas.");
  const key = input.idempotencyKey?.slice(0, 120);
  if (key) {
    const [found] = await q.query<{ installment_group_id: string }>(
      "select installment_group_id from transactions where workspace_id = $1 and idempotency_key = $2", [ctx.workspaceId, `${key}:out`],
    );
    if (found) return { created: false, groupId: found.installment_group_id };
  }
  const groupId = randomUUID();
  const description = (input.description?.trim() || `Transferência ${from.name} → ${to.name}`).slice(0, 200);
  // Perna de saída (conta de origem, aponta a contraparte) e de entrada (conta de destino). Ambas neutras no resultado.
  await q.query(
    `insert into transactions (workspace_id, owner_id, kind, description, amount_cents, account_id, counterpart_account_id,
       internal_transfer, payment_method, occurred_on, status, source, installment_group_id, idempotency_key)
     values ($1, $2, 'transfer', $3, $4, $5, $6, true, 'transfer', $7, 'paid', 'manual', $8, $9),
            ($1, $2, 'transfer', $3, $4, $6, null, true, 'transfer', $7, 'paid', 'manual', $8, $10)`,
    [ctx.workspaceId, ctx.userId, description, input.amountCents, from.id, to.id, date, groupId, key ? `${key}:out` : null, key ? `${key}:in` : null],
  );
  return { created: true, groupId };
}
