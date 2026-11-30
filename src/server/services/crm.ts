import type { Queryable } from "@/lib/db/types";
import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import {
  canTransition, effectiveProposalStatus, pipelineSummary, proposalTotals,
  type PipelineStage, type ProposalItemInput, type ProposalStatus, type StageOutcome,
} from "../finance/proposal";

/** CRM empresarial (BIZ-01). Toda leitura/escrita sob RLS (módulo 'crm'); os mesmos limites são conferidos no banco. */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CrmAction = "read" | "write" | "delete";

export async function crmAccess(q: Queryable, workspaceId: string): Promise<{ business: boolean; read: boolean; write: boolean; delete: boolean }> {
  const [r] = await q.query<{ business: boolean; read: boolean; write: boolean; del: boolean }>(
    `select app.is_business_workspace($1) as business, app.can($1, 'crm', 'read') as read,
            app.can($1, 'crm', 'write') as write, app.can($1, 'crm', 'delete') as del`,
    [workspaceId],
  );
  return { business: r.business, read: r.read, write: r.write, delete: r.del };
}

async function ensure(deps: ServiceDeps, action: CrmAction) {
  const a = await crmAccess(deps.q, deps.ctx.workspaceId);
  if (!a.business) throw new DomainError("invalid", "O CRM está disponível em workspaces empresariais ou profissionais.");
  if (!a[action]) {
    throw new DomainError("forbidden", action === "read" ? "Sem permissão para ver o CRM." : action === "write" ? "Sem permissão para editar o CRM." : "Sem permissão para excluir no CRM.");
  }
}

function dbError(e: unknown): never {
  const msg = e instanceof Error ? e.message : "";
  if (/row-level security|permission denied|Sem permissão/.test(msg)) throw new DomainError("forbidden", "Sem permissão para esta ação no CRM.");
  if (/não encontrad/.test(msg)) throw new DomainError("not_found", msg);
  if (/crm_stages_ws_name_uidx/.test(msg)) throw new DomainError("conflict", "Já existe um estágio com esse nome.");
  if (/crm_accounts_ws_tax_uidx/.test(msg)) throw new DomainError("conflict", "Já existe um cliente com este CPF/CNPJ.");
  if (/inválid|Informe|não é membro|arquivado|não permitida|Adicione|Só propostas|desconto|Não é possível|violates check/.test(msg)) {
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

function optionalId(v: string | null | undefined, field: string): string | null {
  if (!v) return null;
  if (!UUID_RE.test(v)) throw new DomainError("invalid", `${field} inválido.`);
  return v;
}

function cents(v: number | undefined, field: string, allowZero = true): number {
  const n = v ?? 0;
  if (!Number.isInteger(n) || n < 0 || (!allowZero && n === 0) || n > 100_000_000_000) throw new DomainError("invalid", `${field} inválido.`);
  return n;
}

function date(v: string | null | undefined, field: string): string | null {
  if (!v) return null;
  if (!DATE_RE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new DomainError("invalid", `${field} inválida.`);
  return v;
}

/** CPF (11) ou CNPJ (14) com dígitos verificadores. */
export function normalizeTaxId(input: string | null | undefined): string | null {
  const d = (input ?? "").replace(/\D/g, "");
  if (!d) return null;
  const valid = d.length === 11 ? validCpf(d) : d.length === 14 ? validCnpj(d) : false;
  if (!valid) throw new DomainError("invalid", "CPF/CNPJ inválido.");
  return d;
}

function validCpf(d: string): boolean {
  if (/^(\d)\1+$/.test(d)) return false;
  const dv = (len: number) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

function validCnpj(d: string): boolean {
  if (/^(\d)\1+$/.test(d)) return false;
  const dv = (len: number) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((t, x, i) => t + x * Number(d[i]), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

function phone(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const digits = s.replace(/[^\d+]/g, "");
  const e164 = digits.startsWith("+") ? digits : digits.length >= 10 && digits.length <= 11 ? `+55${digits}` : `+${digits}`;
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) throw new DomainError("invalid", "Telefone inválido.");
  return e164;
}

function email(v: string | null | undefined): string | null {
  const s = (v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new DomainError("invalid", "E-mail inválido.");
  return s;
}

// ---------------------------------------------------------------- Estágios

export interface StageRow {
  id: string;
  name: string;
  position: number;
  outcome: StageOutcome;
  archived_at: Date | null;
}

export async function listStages(deps: ServiceDeps, includeArchived = false): Promise<StageRow[]> {
  return deps.q.query<StageRow>(
    `select id, name, position, outcome, archived_at from crm_stages
     where workspace_id = $1 and ($2 or archived_at is null) order by position, name`,
    [deps.ctx.workspaceId, includeArchived],
  );
}

export async function createStage(deps: ServiceDeps, input: { name: string; outcome?: StageOutcome; position?: number }): Promise<string> {
  await ensure(deps, "write");
  const name = text(input.name, 60, "Nome do estágio", true);
  const outcome = input.outcome ?? "open";
  if (!["open", "won", "lost"].includes(outcome)) throw new DomainError("invalid", "Tipo de estágio inválido.");
  return run(async () => {
    const position = input.position ?? Number((await deps.q.query<{ p: number }>(
      "select coalesce(max(position), 0) + 10 as p from crm_stages where workspace_id = $1 and outcome = 'open'", [deps.ctx.workspaceId],
    ))[0].p);
    if (!Number.isInteger(position) || position < 0 || position > 1000) throw new DomainError("invalid", "Posição inválida.");
    const [r] = await deps.q.query<{ id: string }>(
      "insert into crm_stages (workspace_id, name, position, outcome) values ($1, $2, $3, $4) returning id",
      [deps.ctx.workspaceId, name, position, outcome],
    );
    return r.id;
  });
}

export async function updateStage(deps: ServiceDeps, id: string, input: { name?: string; position?: number }): Promise<void> {
  await ensure(deps, "write");
  const name = input.name === undefined ? null : text(input.name, 60, "Nome do estágio", true);
  if (input.position !== undefined && (!Number.isInteger(input.position) || input.position < 0 || input.position > 1000)) throw new DomainError("invalid", "Posição inválida.");
  await run(async () => {
    const rows = await deps.q.query(
      "update crm_stages set name = coalesce($3, name), position = coalesce($4, position) where id = $1 and workspace_id = $2 returning id",
      [id, deps.ctx.workspaceId, name, input.position ?? null],
    );
    if (!rows.length) throw new DomainError("not_found", "Estágio não encontrado.");
  });
}

/** Arquiva o estágio (só sem oportunidades ativas nele — mova-as antes). */
export async function archiveStage(deps: ServiceDeps, id: string): Promise<void> {
  await ensure(deps, "write");
  await run(async () => {
    const [used] = await deps.q.query<{ n: number }>(
      "select count(*)::int as n from crm_opportunities where stage_id = $1 and workspace_id = $2 and archived_at is null", [id, deps.ctx.workspaceId],
    );
    if (used.n > 0) throw new DomainError("invalid", "Mova as oportunidades deste estágio antes de arquivá-lo.");
    const [left] = await deps.q.query<{ n: number }>(
      "select count(*)::int as n from crm_stages where workspace_id = $1 and archived_at is null and outcome = 'open' and id <> $2", [deps.ctx.workspaceId, id],
    );
    const [self] = await deps.q.query<{ outcome: StageOutcome }>("select outcome from crm_stages where id = $1 and workspace_id = $2", [id, deps.ctx.workspaceId]);
    if (!self) throw new DomainError("not_found", "Estágio não encontrado.");
    if (self.outcome === "open" && left.n === 0) throw new DomainError("invalid", "O pipeline precisa de ao menos um estágio em aberto.");
    await deps.q.query("update crm_stages set archived_at = now() where id = $1 and workspace_id = $2", [id, deps.ctx.workspaceId]);
  });
}

// ---------------------------------------------------------------- Clientes e leads

export interface AccountInput {
  kind?: "lead" | "customer";
  name: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  taxId?: string | null;
  source?: string | null;
  notes?: string | null;
  contactId?: string | null;
  responsibleId?: string | null;
}

export interface AccountRow {
  id: string;
  kind: "lead" | "customer";
  name: string;
  company: string | null;
  email: string | null;
  phone_e164: string | null;
  tax_id: string | null;
  source: string | null;
  notes: string | null;
  contact_id: string | null;
  responsible_id: string | null;
  created_at: Date;
  open_opportunities: number;
  open_cents: number;
}

function accountValues(input: AccountInput) {
  const kind = input.kind ?? "lead";
  if (kind !== "lead" && kind !== "customer") throw new DomainError("invalid", "Tipo de cliente inválido.");
  return [
    kind,
    text(input.name, 160, "Nome", true),
    text(input.company, 160, "Empresa"),
    email(input.email),
    phone(input.phone),
    normalizeTaxId(input.taxId),
    text(input.source, 60, "Origem"),
    text(input.notes, 4000, "Observações"),
    optionalId(input.contactId, "Contato"),
    optionalId(input.responsibleId, "Responsável"),
  ];
}

export async function createAccount(deps: ServiceDeps, input: AccountInput): Promise<string> {
  await ensure(deps, "write");
  const values = accountValues(input);
  return run(async () => {
    const [r] = await deps.q.query<{ id: string }>(
      `insert into crm_accounts (workspace_id, kind, name, company, email, phone_e164, tax_id, source, notes, contact_id, responsible_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
      [deps.ctx.workspaceId, ...values],
    );
    return r.id;
  });
}

export async function updateAccount(deps: ServiceDeps, id: string, input: AccountInput): Promise<void> {
  await ensure(deps, "write");
  const values = accountValues(input);
  await run(async () => {
    const rows = await deps.q.query(
      `update crm_accounts set kind = $3, name = $4, company = $5, email = $6, phone_e164 = $7, tax_id = $8, source = $9, notes = $10,
         contact_id = $11, responsible_id = $12 where id = $1 and workspace_id = $2 and archived_at is null returning id`,
      [id, deps.ctx.workspaceId, ...values],
    );
    if (!rows.length) throw new DomainError("not_found", "Cliente não encontrado.");
  });
}

const ACCOUNT_COLUMNS = `a.id, a.kind, a.name, a.company, a.email, a.phone_e164, a.tax_id, a.source, a.notes, a.contact_id, a.responsible_id, a.created_at,
  (select count(*)::int from crm_opportunities o join crm_stages s on s.id = o.stage_id
    where o.account_id = a.id and o.archived_at is null and s.outcome = 'open') as open_opportunities,
  (select coalesce(sum(o.amount_cents), 0)::bigint from crm_opportunities o join crm_stages s on s.id = o.stage_id
    where o.account_id = a.id and o.archived_at is null and s.outcome = 'open') as open_cents`;

export async function listAccounts(deps: ServiceDeps, opts: { search?: string; kind?: "lead" | "customer"; limit?: number } = {}): Promise<AccountRow[]> {
  const search = (opts.search ?? "").trim().slice(0, 80);
  return deps.q.query<AccountRow>(
    `select ${ACCOUNT_COLUMNS} from crm_accounts a
     where a.workspace_id = $1 and a.archived_at is null and ($2::text is null or a.kind = $2)
       and ($3 = '' or a.name ilike '%' || $3 || '%' or a.company ilike '%' || $3 || '%' or a.email ilike '%' || $3 || '%')
     order by a.name limit $4`,
    [deps.ctx.workspaceId, opts.kind ?? null, search.replace(/[%_\\]/g, (c) => `\\${c}`), Math.min(opts.limit ?? 200, 500)],
  );
}

export async function getAccount(deps: ServiceDeps, id: string): Promise<AccountRow | null> {
  if (!UUID_RE.test(id)) return null;
  const [r] = await deps.q.query<AccountRow>(`select ${ACCOUNT_COLUMNS} from crm_accounts a where a.id = $1 and a.workspace_id = $2`, [id, deps.ctx.workspaceId]);
  return r ?? null;
}

export async function archiveAccount(deps: ServiceDeps, id: string): Promise<void> {
  await ensure(deps, "delete");
  await run(async () => {
    const rows = await deps.q.query("update crm_accounts set archived_at = now() where id = $1 and workspace_id = $2 and archived_at is null returning id", [id, deps.ctx.workspaceId]);
    if (!rows.length) throw new DomainError("not_found", "Cliente não encontrado.");
  });
}

// ---------------------------------------------------------------- Oportunidades

export interface OpportunityInput {
  accountId: string;
  title: string;
  amountCents?: number;
  stageId?: string;
  expectedCloseOn?: string | null;
  assigneeId?: string | null;
  notes?: string | null;
}

export interface OpportunityRow {
  id: string;
  account_id: string;
  account_name: string;
  stage_id: string;
  title: string;
  amount_cents: number;
  expected_close_on: string | null;
  assignee_id: string | null;
  lost_reason: string | null;
  notes: string | null;
  closed_at: Date | null;
  created_at: Date;
}

export async function createOpportunity(deps: ServiceDeps, input: OpportunityInput): Promise<string> {
  await ensure(deps, "write");
  const accountId = optionalId(input.accountId, "Cliente");
  if (!accountId) throw new DomainError("invalid", "Escolha o cliente.");
  const title = text(input.title, 200, "Título", true);
  const amount = cents(input.amountCents, "Valor");
  const close = date(input.expectedCloseOn, "Data prevista");
  const assignee = optionalId(input.assigneeId ?? deps.ctx.userId, "Responsável");
  const notes = text(input.notes, 4000, "Observações");
  return run(async () => {
    const stageId = optionalId(input.stageId, "Estágio") ?? (await deps.q.query<{ id: string }>(
      "select id from crm_stages where workspace_id = $1 and archived_at is null and outcome = 'open' order by position, name limit 1", [deps.ctx.workspaceId],
    ))[0]?.id;
    if (!stageId) throw new DomainError("invalid", "Configure ao menos um estágio em aberto no pipeline.");
    const [r] = await deps.q.query<{ id: string }>(
      `insert into crm_opportunities (workspace_id, account_id, stage_id, title, amount_cents, expected_close_on, assignee_id, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [deps.ctx.workspaceId, accountId, stageId, title, amount, close, assignee, notes],
    );
    return r.id;
  });
}

export async function updateOpportunity(deps: ServiceDeps, id: string, input: Omit<OpportunityInput, "accountId" | "stageId">): Promise<void> {
  await ensure(deps, "write");
  const values = [text(input.title, 200, "Título", true), cents(input.amountCents, "Valor"), date(input.expectedCloseOn, "Data prevista"),
    optionalId(input.assigneeId, "Responsável"), text(input.notes, 4000, "Observações")];
  await run(async () => {
    const rows = await deps.q.query(
      `update crm_opportunities set title = $3, amount_cents = $4, expected_close_on = $5, assignee_id = $6, notes = $7
       where id = $1 and workspace_id = $2 and archived_at is null returning id`,
      [id, deps.ctx.workspaceId, ...values],
    );
    if (!rows.length) throw new DomainError("not_found", "Oportunidade não encontrada.");
  });
}

/** Move a oportunidade de estágio. Estágio "perdido" exige motivo; ganho converte o lead em cliente. */
export async function moveOpportunity(deps: ServiceDeps, id: string, stageId: string, lostReason?: string | null): Promise<{ outcome: StageOutcome }> {
  await ensure(deps, "write");
  if (!UUID_RE.test(id) || !UUID_RE.test(stageId)) throw new DomainError("invalid", "Estágio inválido.");
  const reason = text(lostReason, 500, "Motivo da perda");
  return run(async () => {
    const [stage] = await deps.q.query<{ outcome: StageOutcome }>(
      "select outcome from crm_stages where id = $1 and workspace_id = $2 and archived_at is null", [stageId, deps.ctx.workspaceId],
    );
    if (!stage) throw new DomainError("invalid", "Estágio inválido para este workspace.");
    if (stage.outcome === "lost" && !reason) throw new DomainError("invalid", "Informe o motivo da perda.");
    const [r] = await deps.q.query<{ account_id: string }>(
      "update crm_opportunities set stage_id = $3, lost_reason = $4 where id = $1 and workspace_id = $2 and archived_at is null returning account_id",
      [id, deps.ctx.workspaceId, stageId, stage.outcome === "lost" ? reason : null],
    );
    if (!r) throw new DomainError("not_found", "Oportunidade não encontrada.");
    if (stage.outcome === "won") {
      await deps.q.query("update crm_accounts set kind = 'customer' where id = $1 and workspace_id = $2 and kind = 'lead'", [r.account_id, deps.ctx.workspaceId]);
    }
    return { outcome: stage.outcome };
  });
}

export async function deleteOpportunity(deps: ServiceDeps, id: string): Promise<void> {
  await ensure(deps, "delete");
  await run(async () => {
    const rows = await deps.q.query("update crm_opportunities set archived_at = now() where id = $1 and workspace_id = $2 and archived_at is null returning id", [id, deps.ctx.workspaceId]);
    if (!rows.length) throw new DomainError("not_found", "Oportunidade não encontrada.");
  });
}

export async function listOpportunities(deps: ServiceDeps, opts: { accountId?: string } = {}): Promise<OpportunityRow[]> {
  return deps.q.query<OpportunityRow>(
    `select o.id, o.account_id, a.name as account_name, o.stage_id, o.title, o.amount_cents,
       to_char(o.expected_close_on, 'YYYY-MM-DD') as expected_close_on, o.assignee_id, o.lost_reason, o.notes, o.closed_at, o.created_at
     from crm_opportunities o join crm_accounts a on a.id = o.account_id
     where o.workspace_id = $1 and o.archived_at is null and ($2::uuid is null or o.account_id = $2)
     order by o.expected_close_on nulls last, o.created_at desc limit 500`,
    [deps.ctx.workspaceId, opts.accountId ?? null],
  );
}

export async function opportunityHistory(deps: ServiceDeps, id: string) {
  return deps.q.query<{ from_stage: string | null; to_stage: string | null; actor_id: string | null; lost_reason: string | null; created_at: Date }>(
    `select fs.name as from_stage, ts.name as to_stage, e.actor_id, e.lost_reason, e.created_at
     from crm_opportunity_events e left join crm_stages fs on fs.id = e.from_stage_id left join crm_stages ts on ts.id = e.to_stage_id
     where e.opportunity_id = $1 and e.workspace_id = $2 order by e.created_at desc limit 50`,
    [id, deps.ctx.workspaceId],
  );
}

/** Pipeline: colunas por estágio (ordem configurada) com totais calculados em src/server/finance/proposal.ts. */
export async function pipeline(deps: ServiceDeps) {
  const stages = await listStages(deps);
  const opps = await listOpportunities(deps);
  const ps: PipelineStage[] = stages.map((s) => ({ id: s.id, name: s.name, position: s.position, outcome: s.outcome }));
  return pipelineSummary(ps, opps.map((o) => ({ ...o, stageId: o.stage_id, amountCents: Number(o.amount_cents) })));
}

// ---------------------------------------------------------------- Propostas

export interface ProposalRow {
  id: string;
  number: number;
  account_id: string;
  opportunity_id: string | null;
  title: string;
  status: ProposalStatus;
  effective_status: ProposalStatus;
  issued_on: string;
  valid_until: string;
  notes: string | null;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  sent_at: Date | null;
  decided_at: Date | null;
}

export interface ProposalItemRow {
  id: string;
  position: number;
  description: string;
  quantity_milli: number;
  unit_price_cents: number;
  line_total_cents: number;
}

const PROPOSAL_COLUMNS = `id, number, account_id, opportunity_id, title, status, to_char(issued_on, 'YYYY-MM-DD') as issued_on,
  to_char(valid_until, 'YYYY-MM-DD') as valid_until, notes, subtotal_cents, discount_cents, total_cents, sent_at, decided_at`;

function withEffective(deps: ServiceDeps, rows: Omit<ProposalRow, "effective_status">[]): ProposalRow[] {
  const today = localDateString(deps.ctx.now, deps.ctx.timezone);
  return rows.map((r) => ({ ...r, effective_status: effectiveProposalStatus(r.status, r.valid_until, today) }));
}

export async function createProposal(
  deps: ServiceDeps,
  input: { accountId: string; opportunityId?: string | null; title: string; validUntil?: string; validDays?: number; notes?: string | null },
): Promise<string> {
  await ensure(deps, "write");
  const accountId = optionalId(input.accountId, "Cliente");
  if (!accountId) throw new DomainError("invalid", "Escolha o cliente.");
  const title = text(input.title, 200, "Título", true);
  const today = localDateString(deps.ctx.now, deps.ctx.timezone);
  let validUntil = date(input.validUntil, "Validade");
  if (!validUntil) {
    const days = input.validDays ?? 15;
    if (!Number.isInteger(days) || days < 0 || days > 365) throw new DomainError("invalid", "Validade inválida.");
    validUntil = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  }
  if (validUntil < today) throw new DomainError("invalid", "A validade não pode ser anterior à data de emissão.");
  return run(async () => {
    const [r] = await deps.q.query<{ id: string }>(
      `insert into crm_proposals (workspace_id, account_id, opportunity_id, title, issued_on, valid_until, notes)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [deps.ctx.workspaceId, accountId, optionalId(input.opportunityId, "Oportunidade"), title, today, validUntil, text(input.notes, 4000, "Observações")],
    );
    return r.id;
  });
}

/** Substitui os itens (rascunho) e grava o total calculado. O banco recalcula com a mesma fórmula e os valores são conferidos. */
export async function setProposalItems(deps: ServiceDeps, id: string, items: ProposalItemInput[], discountCents = 0) {
  await ensure(deps, "write");
  let totals;
  try {
    totals = proposalTotals(items, discountCents);
  } catch (e) {
    throw new DomainError("invalid", e instanceof Error ? e.message : "Itens inválidos.");
  }
  return run(async () => {
    const [r] = await deps.q.query<{ subtotal_cents: number; discount_cents: number; total_cents: number }>(
      "select * from public.crm_set_proposal_items($1, $2, $3)",
      [id, JSON.stringify(items.map((i) => ({ description: i.description.trim(), quantityMilli: i.quantityMilli, unitPriceCents: i.unitPriceCents }))), discountCents],
    );
    if (Number(r.total_cents) !== totals.totalCents || Number(r.subtotal_cents) !== totals.subtotalCents) {
      throw new Error("Divergência no cálculo da proposta entre servidor e banco.");
    }
    return totals;
  });
}

export async function updateProposal(deps: ServiceDeps, id: string, input: { title: string; validUntil: string; notes?: string | null }): Promise<void> {
  await ensure(deps, "write");
  const title = text(input.title, 200, "Título", true);
  const validUntil = date(input.validUntil, "Validade");
  if (!validUntil) throw new DomainError("invalid", "Informe a validade.");
  await run(async () => {
    const rows = await deps.q.query(
      "update crm_proposals set title = $3, valid_until = $4, notes = $5 where id = $1 and workspace_id = $2 and status = 'draft' returning id",
      [id, deps.ctx.workspaceId, title, validUntil, text(input.notes, 4000, "Observações")],
    );
    if (!rows.length) throw new DomainError("invalid", "Só propostas em rascunho podem ser editadas.");
  });
}

export async function setProposalStatus(deps: ServiceDeps, id: string, to: ProposalStatus): Promise<void> {
  await ensure(deps, "write");
  await run(async () => {
    const [p] = await deps.q.query<{ status: ProposalStatus; valid_until: string }>(
      "select status, to_char(valid_until, 'YYYY-MM-DD') as valid_until from crm_proposals where id = $1 and workspace_id = $2", [id, deps.ctx.workspaceId],
    );
    if (!p) throw new DomainError("not_found", "Proposta não encontrada.");
    if (!canTransition(p.status, to)) throw new DomainError("invalid", "Mudança de status não permitida.");
    const today = localDateString(deps.ctx.now, deps.ctx.timezone);
    if ((to === "sent" || to === "accepted") && p.valid_until < today) throw new DomainError("invalid", "Proposta com validade vencida: volte para rascunho e ajuste a validade.");
    await deps.q.query("update crm_proposals set status = $3 where id = $1 and workspace_id = $2", [id, deps.ctx.workspaceId, to]);
  });
}

export async function deleteProposal(deps: ServiceDeps, id: string): Promise<void> {
  await ensure(deps, "delete");
  await run(async () => {
    const rows = await deps.q.query("delete from crm_proposals where id = $1 and workspace_id = $2 and status = 'draft' returning id", [id, deps.ctx.workspaceId]);
    if (!rows.length) throw new DomainError("invalid", "Só propostas em rascunho podem ser excluídas.");
  });
}

export async function listProposals(deps: ServiceDeps, opts: { accountId?: string } = {}): Promise<ProposalRow[]> {
  const rows = await deps.q.query<Omit<ProposalRow, "effective_status">>(
    `select ${PROPOSAL_COLUMNS} from crm_proposals where workspace_id = $1 and ($2::uuid is null or account_id = $2) order by number desc limit 200`,
    [deps.ctx.workspaceId, opts.accountId ?? null],
  );
  return withEffective(deps, rows);
}

export async function getProposal(deps: ServiceDeps, id: string): Promise<{ proposal: ProposalRow; items: ProposalItemRow[] } | null> {
  if (!UUID_RE.test(id)) return null;
  const [p] = await deps.q.query<Omit<ProposalRow, "effective_status">>(`select ${PROPOSAL_COLUMNS} from crm_proposals where id = $1 and workspace_id = $2`, [id, deps.ctx.workspaceId]);
  if (!p) return null;
  const items = await deps.q.query<ProposalItemRow>(
    "select id, position, description, quantity_milli, unit_price_cents, line_total_cents from crm_proposal_items where proposal_id = $1 order by position", [id],
  );
  return { proposal: withEffective(deps, [p])[0], items };
}
