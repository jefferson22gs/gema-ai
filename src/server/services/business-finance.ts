import type { Queryable } from "@/lib/db/types";
import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import {
  buildDre, isDate, isMonth, isOverdue, planPayment, shiftMonth, titleBalance,
  type DreCategory, type DreGroup, type DreRegime, type DreStatement, type DreTitle, type TitleKind, type TitleStatus,
} from "../finance/dre";

/**
 * Financeiro empresarial (BIZ-02): títulos a pagar/receber, baixas, centros de custo e DRE gerencial.
 * Sob RLS (módulo 'finance'); saldo/status mantidos no banco; DRE calculada em src/server/finance/dre.ts.
 * Não toca no financeiro pessoal (transactions): nenhum lançamento privado de outro membro é lido aqui.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METHODS = ["pix", "boleto", "transfer", "card", "cash", "other"] as const;
export type PaymentMethod = (typeof METHODS)[number];
const DRE_GROUPS: DreGroup[] = ["gross_revenue", "financial_income", "deduction", "cost", "operating_expense", "financial_expense"];

export async function bizFinanceAccess(q: Queryable, workspaceId: string) {
  const [r] = await q.query<{ business: boolean; read: boolean; write: boolean; del: boolean }>(
    `select app.is_business_workspace($1) as business, app.can($1, 'finance', 'read') as read,
            app.can($1, 'finance', 'write') as write, app.can($1, 'finance', 'delete') as del`,
    [workspaceId],
  );
  return { business: r.business, read: r.read, write: r.write, delete: r.del };
}

async function ensure(deps: ServiceDeps, action: "read" | "write" | "delete") {
  const a = await bizFinanceAccess(deps.q, deps.ctx.workspaceId);
  if (!a.business) throw new DomainError("invalid", "O financeiro empresarial está disponível em workspaces empresariais ou profissionais.");
  if (!a[action]) throw new DomainError("forbidden", action === "read" ? "Sem permissão para ver o financeiro." : "Sem permissão para alterar o financeiro.");
}

function dbError(e: unknown): never {
  const msg = e instanceof Error ? e.message : "";
  if (/row-level security|permission denied|Sem permissão/.test(msg)) throw new DomainError("forbidden", "Sem permissão para esta ação no financeiro.");
  if (/não encontrad/.test(msg)) throw new DomainError("not_found", msg);
  if (/_ws_name_uidx/.test(msg)) throw new DomainError("conflict", "Já existe um cadastro com esse nome.");
  if (/inválid|Informe|quitado|cancelado|maior que o saldo|abaixo do que|Estorne|já estornada|não mudam|violates check/.test(msg)) {
    throw new DomainError("invalid", /violates check/.test(msg) ? "Dados inválidos." : msg);
  }
  throw e;
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw e;
    dbError(e);
  }
}

function text(v: string | null | undefined, max: number, field: string, required = false): string | null {
  const s = (v ?? "").trim();
  if (!s) {
    if (required) throw new DomainError("invalid", `${field} é obrigatório.`);
    return null;
  }
  if (s.length > max) throw new DomainError("invalid", `${field}: até ${max} caracteres.`);
  return s;
}

function id(v: string | null | undefined, field: string): string | null {
  if (!v) return null;
  if (!UUID_RE.test(v)) throw new DomainError("invalid", `${field} inválido.`);
  return v;
}

function day(v: string | null | undefined, field: string): string {
  if (!v || !isDate(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new DomainError("invalid", `${field} inválida.`);
  return v;
}

// ---------------------------------------------------------------- Centros de custo e categorias

export interface CostCenterRow { id: string; name: string; code: string | null }
export interface BizCategoryRow { id: string; name: string; dre_group: DreGroup }

export async function listCostCenters(deps: ServiceDeps): Promise<CostCenterRow[]> {
  return deps.q.query<CostCenterRow>("select id, name, code from biz_cost_centers where workspace_id = $1 and archived_at is null order by name", [deps.ctx.workspaceId]);
}

export async function createCostCenter(deps: ServiceDeps, input: { name: string; code?: string | null }): Promise<string> {
  await ensure(deps, "write");
  const name = text(input.name, 80, "Nome", true);
  const code = text(input.code, 20, "Código");
  return run(async () => (await deps.q.query<{ id: string }>(
    "insert into biz_cost_centers (workspace_id, name, code) values ($1, $2, $3) returning id", [deps.ctx.workspaceId, name, code],
  ))[0].id);
}

export async function archiveCostCenter(deps: ServiceDeps, costCenterId: string): Promise<void> {
  await ensure(deps, "write");
  await run(async () => {
    const rows = await deps.q.query("update biz_cost_centers set archived_at = now() where id = $1 and workspace_id = $2 and archived_at is null returning id", [costCenterId, deps.ctx.workspaceId]);
    if (!rows.length) throw new DomainError("not_found", "Centro de custo não encontrado.");
  });
}

export async function listBizCategories(deps: ServiceDeps): Promise<BizCategoryRow[]> {
  return deps.q.query<BizCategoryRow>(
    "select id, name, dre_group from biz_categories where workspace_id = $1 and archived_at is null order by dre_group, name", [deps.ctx.workspaceId],
  );
}

export async function createBizCategory(deps: ServiceDeps, input: { name: string; group: DreGroup }): Promise<string> {
  await ensure(deps, "write");
  const name = text(input.name, 80, "Nome", true);
  if (!DRE_GROUPS.includes(input.group)) throw new DomainError("invalid", "Grupo da DRE inválido.");
  return run(async () => (await deps.q.query<{ id: string }>(
    "insert into biz_categories (workspace_id, name, dre_group) values ($1, $2, $3) returning id", [deps.ctx.workspaceId, name, input.group],
  ))[0].id);
}

// ---------------------------------------------------------------- Títulos

export interface TitleInput {
  kind: TitleKind;
  description: string;
  counterpartyName?: string | null;
  crmAccountId?: string | null;
  amountCents: number;
  competenceDate: string;
  dueDate: string;
  categoryId?: string | null;
  costCenterId?: string | null;
  documentRef?: string | null;
  notes?: string | null;
  idempotencyKey?: string;
}

export interface TitleRow {
  id: string;
  kind: TitleKind;
  description: string;
  counterparty_name: string | null;
  crm_account_id: string | null;
  amount_cents: number;
  paid_cents: number;
  open_cents: number;
  competence_date: string;
  due_date: string;
  last_paid_on: string | null;
  category_id: string | null;
  category_name: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
  document_ref: string | null;
  status: TitleStatus;
  overdue: boolean;
}

function titleValues(input: Omit<TitleInput, "kind" | "idempotencyKey">) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > 100_000_000_000) throw new DomainError("invalid", "Valor inválido.");
  return [
    text(input.description, 200, "Descrição", true),
    text(input.counterpartyName, 160, "Fornecedor/cliente"),
    id(input.crmAccountId, "Cliente"),
    input.amountCents,
    day(input.competenceDate, "Data de competência"),
    day(input.dueDate, "Data de vencimento"),
    id(input.categoryId, "Categoria"),
    id(input.costCenterId, "Centro de custo"),
    text(input.documentRef, 60, "Documento"),
    text(input.notes, 2000, "Observações"),
  ];
}

export async function createTitle(deps: ServiceDeps, input: TitleInput): Promise<{ id: string; created: boolean }> {
  await ensure(deps, "write");
  if (input.kind !== "payable" && input.kind !== "receivable") throw new DomainError("invalid", "Tipo de título inválido.");
  const values = titleValues(input);
  const key = input.idempotencyKey?.slice(0, 120) || null;
  return run(async () => {
    if (key) {
      const [found] = await deps.q.query<{ id: string }>("select id from biz_titles where workspace_id = $1 and idempotency_key = $2", [deps.ctx.workspaceId, key]);
      if (found) return { id: found.id, created: false };
    }
    const [r] = await deps.q.query<{ id: string }>(
      `insert into biz_titles (workspace_id, kind, description, counterparty_name, crm_account_id, amount_cents, competence_date, due_date,
         category_id, cost_center_id, document_ref, notes, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
      [deps.ctx.workspaceId, input.kind, ...values, key],
    );
    return { id: r.id, created: true };
  });
}

export async function updateTitle(deps: ServiceDeps, titleId: string, input: Omit<TitleInput, "kind" | "idempotencyKey">): Promise<void> {
  await ensure(deps, "write");
  const values = titleValues(input);
  await run(async () => {
    const rows = await deps.q.query(
      `update biz_titles set description = $3, counterparty_name = $4, crm_account_id = $5, amount_cents = $6, competence_date = $7, due_date = $8,
         category_id = $9, cost_center_id = $10, document_ref = $11, notes = $12 where id = $1 and workspace_id = $2 returning id`,
      [titleId, deps.ctx.workspaceId, ...values],
    );
    if (!rows.length) throw new DomainError("not_found", "Título não encontrado.");
  });
}

export async function listTitles(
  deps: ServiceDeps,
  opts: { kind?: TitleKind; status?: "pending" | "all" | "paid" | "cancelled"; limit?: number } = {},
): Promise<TitleRow[]> {
  const today = localDateString(deps.ctx.now, deps.ctx.timezone);
  const status = opts.status ?? "pending";
  const rows = await deps.q.query<Omit<TitleRow, "overdue" | "open_cents">>(
    `select t.id, t.kind, t.description, t.counterparty_name, t.crm_account_id, t.amount_cents, t.paid_cents,
       to_char(t.competence_date, 'YYYY-MM-DD') as competence_date, to_char(t.due_date, 'YYYY-MM-DD') as due_date,
       to_char(t.last_paid_on, 'YYYY-MM-DD') as last_paid_on, t.category_id, c.name as category_name,
       t.cost_center_id, cc.name as cost_center_name, t.document_ref, t.status
     from biz_titles t
     left join biz_categories c on c.id = t.category_id
     left join biz_cost_centers cc on cc.id = t.cost_center_id
     where t.workspace_id = $1 and ($2::text is null or t.kind = $2)
       and (case $3 when 'pending' then t.status in ('open', 'partial') when 'paid' then t.status = 'paid'
                    when 'cancelled' then t.status = 'cancelled' else true end)
     order by t.due_date, t.created_at limit $4`,
    [deps.ctx.workspaceId, opts.kind ?? null, status, Math.min(opts.limit ?? 300, 1000)],
  );
  return rows.map((r) => {
    const amount = Number(r.amount_cents), paid = Number(r.paid_cents);
    return { ...r, amount_cents: amount, paid_cents: paid, open_cents: r.status === "cancelled" ? 0 : amount - paid, overdue: isOverdue(r.status, r.due_date, today) };
  });
}

export async function listTitlePayments(deps: ServiceDeps, titleId: string) {
  return deps.q.query<{ id: string; amount_cents: number; paid_on: string; method: string | null; note: string | null; reversed_at: Date | null }>(
    `select id, amount_cents, to_char(paid_on, 'YYYY-MM-DD') as paid_on, method, note, reversed_at
     from biz_title_payments where title_id = $1 and workspace_id = $2 order by paid_on, created_at`,
    [titleId, deps.ctx.workspaceId],
  );
}

/** Baixa parcial (com valor) ou total (sem valor = saldo inteiro). Validada aqui e, sob bloqueio, no banco. */
export async function registerPayment(
  deps: ServiceDeps,
  titleId: string,
  input: { amountCents?: number; paidOn?: string; method?: PaymentMethod | null; note?: string | null; idempotencyKey?: string },
): Promise<{ paymentId: string; status: TitleStatus; paidCents: number; openCents: number; created: boolean }> {
  await ensure(deps, "write");
  if (!UUID_RE.test(titleId)) throw new DomainError("invalid", "Título inválido.");
  const paidOn = input.paidOn ? day(input.paidOn, "Data do pagamento") : localDateString(deps.ctx.now, deps.ctx.timezone);
  if (input.method && !METHODS.includes(input.method)) throw new DomainError("invalid", "Forma de pagamento inválida.");
  const note = text(input.note, 200, "Observação");
  return run(async () => {
    const [t] = await deps.q.query<{ amount_cents: number; status: TitleStatus }>(
      "select amount_cents, status from biz_titles where id = $1 and workspace_id = $2", [titleId, deps.ctx.workspaceId],
    );
    if (!t) throw new DomainError("not_found", "Título não encontrado.");
    if (!input.idempotencyKey) {
      const payments = await listTitlePayments(deps, titleId);
      const balance = titleBalance(Number(t.amount_cents), payments.map((p) => ({ amountCents: Number(p.amount_cents), paidOn: p.paid_on, reversed: !!p.reversed_at })), t.status === "cancelled");
      try {
        planPayment(balance, input.amountCents);
      } catch (e) {
        throw new DomainError("invalid", e instanceof Error ? e.message : "Baixa inválida.");
      }
    }
    const [r] = await deps.q.query<{ payment_id: string; status: TitleStatus; paid_cents: number; open_cents: number; created: boolean }>(
      "select * from public.biz_register_payment($1, $2, $3, $4, $5, $6)",
      [titleId, input.amountCents ?? null, paidOn, input.method ?? null, note, input.idempotencyKey?.slice(0, 120) || null],
    );
    return { paymentId: r.payment_id, status: r.status, paidCents: Number(r.paid_cents), openCents: Number(r.open_cents), created: r.created };
  });
}

export async function reversePayment(deps: ServiceDeps, paymentId: string): Promise<TitleStatus> {
  await ensure(deps, "write");
  if (!UUID_RE.test(paymentId)) throw new DomainError("invalid", "Baixa inválida.");
  return run(async () => {
    const [r] = await deps.q.query<{ s: TitleStatus }>("select public.biz_reverse_payment($1) as s", [paymentId]);
    return r.s;
  });
}

export async function cancelTitle(deps: ServiceDeps, titleId: string, reason?: string | null): Promise<void> {
  await ensure(deps, "write");
  if (!UUID_RE.test(titleId)) throw new DomainError("invalid", "Título inválido.");
  await run(async () => {
    await deps.q.query("select public.biz_cancel_title($1, $2)", [titleId, text(reason, 300, "Motivo")]);
  });
}

export interface BizSummary {
  payableOpenCents: number;
  receivableOpenCents: number;
  payableOverdueCents: number;
  receivableOverdueCents: number;
  overdueCount: number;
  dueNext7Cents: { payable: number; receivable: number };
}

export function summarize(titles: TitleRow[], today: string): BizSummary {
  const in7 = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const s: BizSummary = { payableOpenCents: 0, receivableOpenCents: 0, payableOverdueCents: 0, receivableOverdueCents: 0, overdueCount: 0, dueNext7Cents: { payable: 0, receivable: 0 } };
  for (const t of titles) {
    if (t.status !== "open" && t.status !== "partial") continue;
    if (t.kind === "payable") s.payableOpenCents += t.open_cents;
    else s.receivableOpenCents += t.open_cents;
    if (t.overdue) {
      s.overdueCount++;
      if (t.kind === "payable") s.payableOverdueCents += t.open_cents;
      else s.receivableOverdueCents += t.open_cents;
    } else if (t.due_date <= in7) s.dueNext7Cents[t.kind === "payable" ? "payable" : "receivable"] += t.open_cents;
  }
  return s;
}

// ---------------------------------------------------------------- DRE

/** Carrega os títulos relevantes ao mês (competência no mês ou baixa no mês) e monta a DRE no regime pedido. */
export async function dre(deps: ServiceDeps, month: string, regime: DreRegime): Promise<DreStatement> {
  await ensure(deps, "read");
  if (!isMonth(month)) throw new DomainError("invalid", "Mês inválido (use AAAA-MM).");
  if (regime !== "accrual" && regime !== "cash") throw new DomainError("invalid", "Regime inválido.");
  const start = `${month}-01`;
  const end = `${shiftMonth(month, 1)}-01`;
  const rows = await deps.q.query<{ id: string; kind: TitleKind; amount_cents: number; competence_date: string; status: TitleStatus; category_id: string | null; cost_center_id: string | null }>(
    `select t.id, t.kind, t.amount_cents, to_char(t.competence_date, 'YYYY-MM-DD') as competence_date, t.status, t.category_id, t.cost_center_id
     from biz_titles t where t.workspace_id = $1 and (
       (t.competence_date >= $2::date and t.competence_date < $3::date)
       or exists (select 1 from biz_title_payments p where p.title_id = t.id and p.paid_on >= $2::date and p.paid_on < $3::date))`,
    [deps.ctx.workspaceId, start, end],
  );
  const payments = rows.length ? await deps.q.query<{ title_id: string; amount_cents: number; paid_on: string; reversed: boolean }>(
    `select title_id, amount_cents, to_char(paid_on, 'YYYY-MM-DD') as paid_on, reversed_at is not null as reversed
     from biz_title_payments where workspace_id = $1 and title_id = any($2::uuid[])`,
    [deps.ctx.workspaceId, rows.map((r) => r.id)],
  ) : [];
  const byTitle = new Map<string, DreTitle["payments"]>();
  for (const p of payments) {
    const list = byTitle.get(p.title_id) ?? [];
    list.push({ amountCents: Number(p.amount_cents), paidOn: p.paid_on, reversed: p.reversed });
    byTitle.set(p.title_id, list);
  }
  const titles: DreTitle[] = rows.map((r) => ({
    id: r.id, kind: r.kind, amountCents: Number(r.amount_cents), competenceDate: r.competence_date, cancelled: r.status === "cancelled",
    categoryId: r.category_id, costCenterId: r.cost_center_id, payments: byTitle.get(r.id) ?? [],
  }));
  const categories: DreCategory[] = (await deps.q.query<{ id: string; name: string; dre_group: DreGroup }>(
    "select id, name, dre_group from biz_categories where workspace_id = $1", [deps.ctx.workspaceId],
  )).map((c) => ({ id: c.id, name: c.name, group: c.dre_group }));
  const costCenters = await deps.q.query<{ id: string; name: string }>("select id, name from biz_cost_centers where workspace_id = $1", [deps.ctx.workspaceId]);
  return buildDre(titles, { month, regime, categories, costCenters });
}
