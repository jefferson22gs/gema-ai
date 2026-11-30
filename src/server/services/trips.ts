import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import { computeTripBudget, isTripCategory, type BudgetSummary, type TripCategory } from "../travel/budget";

/**
 * Planejamento de viagem (TRV-01). Tudo sob RLS do usuário (db.asUser); regras de acesso e integridade
 * ficam no banco (migration 20261130000302): viagem privada só do dono e participantes; conteúdo editável
 * por participantes com calendar.write; dados da viagem só pelo dono/admin.
 */

export const CHECKLIST_SECTIONS = ["documents", "luggage", "tasks", "other"] as const;
export type ChecklistSection = (typeof CHECKLIST_SECTIONS)[number];
export const CHECKLIST_SECTION_LABEL: Record<ChecklistSection, string> = {
  documents: "Documentos",
  luggage: "Mala",
  tasks: "Antes de ir",
  other: "Outros",
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ");
const optional = (s: string | null | undefined, max: number, what: string): string | null => {
  const v = (s ?? "").trim();
  if (!v) return null;
  if (v.length > max) throw new DomainError("invalid", `${what} com até ${max} caracteres.`);
  return v;
};

/** Mensagens das funções de integridade do banco, repassadas como estão. */
const GUARD_MESSAGES = [
  "Viagem indisponível",
  "O item não pode mudar de viagem",
  "Participante não é membro do workspace",
  "O dono da viagem já participa",
  "O dia do roteiro precisa estar entre as datas da viagem",
  "Lançamento indisponível para esta viagem",
  "Documento indisponível",
  "Há itens do roteiro fora das novas datas; mova-os antes",
  "A viagem não pode mudar de workspace",
];

async function guarded<T>(fn: () => Promise<T>, forbidden = "Sem permissão para alterar esta viagem."): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw e;
    const msg = e instanceof Error ? e.message : "";
    const known = GUARD_MESSAGES.find((m) => msg.includes(m));
    if (known) throw new DomainError("invalid", `${known}.`);
    if (/trip_expenses_transaction_id_key|duplicate key.*trip_expenses/.test(msg)) throw new DomainError("conflict", "Este lançamento já está vinculado a uma viagem.");
    if (/trip_participants_pkey/.test(msg)) throw new DomainError("conflict", "Esta pessoa já participa da viagem.");
    if (/trip_budget_lines_trip_id_category_key/.test(msg)) throw new DomainError("conflict", "Categoria já planejada.");
    if (/row-level security/.test(msg)) throw new DomainError("forbidden", forbidden);
    if (/trips_dates/.test(msg)) throw new DomainError("invalid", "Datas inválidas: a volta precisa ser depois da ida (até 1 ano).");
    if (/check constraint/.test(msg)) throw new DomainError("invalid", "Dados inválidos.");
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------
// Viagens

export interface TripRow {
  id: string;
  name: string;
  destination: string;
  starts_on: string;
  ends_on: string;
  notes: string | null;
  visibility: "private" | "workspace";
  owner_id: string;
  currency: string;
  participant_count: number;
}

const TRIP_COLS = `t.id, t.name, t.destination, to_char(t.starts_on, 'YYYY-MM-DD') as starts_on, to_char(t.ends_on, 'YYYY-MM-DD') as ends_on,
  t.notes, t.visibility, t.owner_id, t.currency,
  (select count(*) from trip_participants p where p.trip_id = t.id)::int as participant_count`;

export interface TripInput {
  name: string;
  destination: string;
  startsOn: string;
  endsOn: string;
  notes?: string | null;
  visibility?: "private" | "workspace";
}

function validateTrip(input: TripInput) {
  const name = clean(input.name);
  const destination = clean(input.destination);
  if (!name || name.length > 80) throw new DomainError("invalid", "Nome da viagem obrigatório (até 80 caracteres).");
  if (!destination || destination.length > 120) throw new DomainError("invalid", "Destino obrigatório (até 120 caracteres).");
  if (!isDate(input.startsOn) || !isDate(input.endsOn)) throw new DomainError("invalid", "Informe datas válidas de ida e volta.");
  if (input.endsOn < input.startsOn) throw new DomainError("invalid", "A volta precisa ser no mesmo dia ou depois da ida.");
  return { name, destination, notes: optional(input.notes, 2000, "Observações") };
}

export async function listTrips({ q, ctx }: ServiceDeps): Promise<TripRow[]> {
  // Próximas/em andamento primeiro (da mais próxima), depois as passadas (da mais recente). "Hoje" no fuso do usuário.
  return q.query<TripRow>(
    `select ${TRIP_COLS} from trips t where t.workspace_id = $1
     order by (t.ends_on < $2::date), case when t.ends_on >= $2::date then t.starts_on end asc, t.starts_on desc limit 200`,
    [ctx.workspaceId, localDateString(ctx.now, ctx.timezone)],
  );
}

export async function getTrip({ q, ctx }: ServiceDeps, id: string): Promise<TripRow | null> {
  const rows = await q.query<TripRow>(`select ${TRIP_COLS} from trips t where t.id = $1 and t.workspace_id = $2`, [id, ctx.workspaceId]);
  return rows[0] ?? null;
}

export async function createTrip(deps: ServiceDeps, input: TripInput): Promise<string> {
  const v = validateTrip(input);
  return guarded(async () => {
    const [row] = await deps.q.query<{ id: string }>(
      `insert into trips (workspace_id, owner_id, visibility, name, destination, starts_on, ends_on, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [deps.ctx.workspaceId, deps.ctx.userId, input.visibility ?? "workspace", v.name, v.destination, input.startsOn, input.endsOn, v.notes],
    );
    return row.id;
  }, "Sem permissão para criar viagens neste workspace.");
}

export async function updateTrip({ q, ctx }: ServiceDeps, id: string, input: TripInput): Promise<void> {
  const v = validateTrip(input);
  await guarded(async () => {
    const rows = await q.query(
      `update trips set name = $3, destination = $4, starts_on = $5, ends_on = $6, notes = $7, visibility = coalesce($8, visibility)
       where id = $1 and workspace_id = $2 returning id`,
      [id, ctx.workspaceId, v.name, v.destination, input.startsOn, input.endsOn, v.notes, input.visibility ?? null],
    );
    if (!rows.length) throw new DomainError("not_found", "Viagem não encontrada ou sem permissão para editar.");
  });
}

export async function deleteTrip({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("delete from trips where id = $1 and workspace_id = $2 returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

/** O usuário pode editar o conteúdo (roteiro/orçamento/checklist) e/ou gerir a viagem? */
export async function tripPermissions({ q }: ServiceDeps, id: string): Promise<{ canEdit: boolean; canManage: boolean }> {
  const [row] = await q.query<{ can_edit: boolean; can_manage: boolean }>(
    "select app.trip_access($1, 'write') as can_edit, app.trip_manage($1) as can_manage",
    [id],
  );
  return { canEdit: !!row?.can_edit, canManage: !!row?.can_manage };
}

// ---------------------------------------------------------------------------------------------------
// Participantes (membros do workspace)

export interface ParticipantRow {
  user_id: string;
  name: string | null;
}

export async function listParticipants({ q, ctx }: ServiceDeps, tripId: string): Promise<ParticipantRow[]> {
  return q.query<ParticipantRow>(
    `select p.user_id, public.member_display_name(p.user_id) as name from trip_participants p
     where p.trip_id = $1 and p.workspace_id = $2 order by p.created_at`,
    [tripId, ctx.workspaceId],
  );
}

export async function addParticipant({ q, ctx }: ServiceDeps, tripId: string, userId: string): Promise<void> {
  await guarded(async () => {
    await q.query("insert into trip_participants (trip_id, workspace_id, user_id, added_by) values ($1, $2, $3, $4)", [tripId, ctx.workspaceId, userId, ctx.userId]);
  }, "Só quem criou a viagem (ou um administrador) adiciona participantes.");
}

export async function removeParticipant({ q, ctx }: ServiceDeps, tripId: string, userId: string): Promise<boolean> {
  const rows = await q.query("delete from trip_participants where trip_id = $1 and workspace_id = $2 and user_id = $3 returning user_id", [tripId, ctx.workspaceId, userId]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------------
// Roteiro

export interface ItineraryItem {
  id: string;
  day: string;
  starts_at: string | null;
  title: string;
  place: string | null;
  notes: string | null;
}

export interface ItineraryInput {
  day: string;
  startsAt?: string | null;
  title: string;
  place?: string | null;
  notes?: string | null;
}

function validateItem(input: ItineraryInput) {
  if (!isDate(input.day)) throw new DomainError("invalid", "Dia inválido.");
  const startsAt = input.startsAt?.trim() || null;
  if (startsAt && !TIME_RE.test(startsAt)) throw new DomainError("invalid", "Horário inválido (use HH:MM).");
  const title = clean(input.title);
  if (!title || title.length > 120) throw new DomainError("invalid", "Descreva a atividade (até 120 caracteres).");
  return { startsAt, title, place: optional(input.place, 160, "Local"), notes: optional(input.notes, 1000, "Observação") };
}

export async function listItinerary({ q, ctx }: ServiceDeps, tripId: string): Promise<ItineraryItem[]> {
  return q.query<ItineraryItem>(
    `select id, to_char(day, 'YYYY-MM-DD') as day, to_char(starts_at, 'HH24:MI') as starts_at, title, place, notes
     from trip_itinerary_items where trip_id = $1 and workspace_id = $2 order by day, starts_at nulls first, created_at limit 1000`,
    [tripId, ctx.workspaceId],
  );
}

export async function addItineraryItem({ q, ctx }: ServiceDeps, tripId: string, input: ItineraryInput): Promise<string> {
  const v = validateItem(input);
  return guarded(async () => {
    const rows = await q.query<{ id: string }>(
      `insert into trip_itinerary_items (trip_id, workspace_id, created_by, day, starts_at, title, place, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [tripId, ctx.workspaceId, ctx.userId, input.day, v.startsAt, v.title, v.place, v.notes],
    );
    return rows[0].id;
  });
}

export async function updateItineraryItem({ q, ctx }: ServiceDeps, id: string, input: ItineraryInput): Promise<void> {
  const v = validateItem(input);
  await guarded(async () => {
    const rows = await q.query(
      "update trip_itinerary_items set day = $3, starts_at = $4, title = $5, place = $6, notes = $7 where id = $1 and workspace_id = $2 returning id",
      [id, ctx.workspaceId, input.day, v.startsAt, v.title, v.place, v.notes],
    );
    if (!rows.length) throw new DomainError("not_found", "Item do roteiro não encontrado ou sem permissão.");
  });
}

export async function removeItineraryItem({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("delete from trip_itinerary_items where id = $1 and workspace_id = $2 returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

/** Dias da viagem (YYYY-MM-DD), inclusive, para agrupar o roteiro. */
export function tripDays(startsOn: string, endsOn: string): string[] {
  const out: string[] = [];
  const [y, m, d] = startsOn.split("-").map(Number);
  for (let i = 0; i <= 366; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (day > endsOn) break;
    out.push(day);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Orçamento planejado x real

export async function setBudgetLine({ q, ctx }: ServiceDeps, tripId: string, category: string, plannedCents: number): Promise<void> {
  if (!isTripCategory(category)) throw new DomainError("invalid", "Categoria inválida.");
  if (!Number.isSafeInteger(plannedCents) || plannedCents < 0 || plannedCents > 100_000_000_000) throw new DomainError("invalid", "Valor planejado inválido.");
  await guarded(async () => {
    const rows = await q.query(
      `insert into trip_budget_lines (trip_id, workspace_id, category, planned_cents) values ($1, $2, $3, $4)
       on conflict (trip_id, category) do update set planned_cents = excluded.planned_cents returning id`,
      [tripId, ctx.workspaceId, category, plannedCents],
    );
    if (!rows.length) throw new DomainError("forbidden", "Sem permissão para alterar esta viagem.");
  });
}

export async function removeBudgetLine({ q, ctx }: ServiceDeps, tripId: string, category: string): Promise<boolean> {
  const rows = await q.query("delete from trip_budget_lines where trip_id = $1 and workspace_id = $2 and category = $3 returning id", [tripId, ctx.workspaceId, category]);
  return rows.length > 0;
}

export async function tripBudget({ q }: ServiceDeps, tripId: string): Promise<BudgetSummary> {
  const [planned, spent] = await Promise.all([
    q.query<{ category: TripCategory; planned_cents: number }>("select category, planned_cents from trip_budget_lines where trip_id = $1", [tripId]),
    q.query<{ category: TripCategory; kind: "expense" | "refund"; amount_cents: number }>("select category, kind, amount_cents from public.trip_spent_entries($1)", [tripId]),
  ]);
  return computeTripBudget(
    planned.map((p) => ({ category: p.category, plannedCents: Number(p.planned_cents) })),
    spent.map((s) => ({ category: s.category, kind: s.kind, amountCents: Number(s.amount_cents) })),
  );
}

export interface TripExpenseRow {
  id: string;
  transaction_id: string;
  category: TripCategory;
  /** Descrição só aparece para quem enxerga o lançamento pela RLS de transactions. */
  description: string | null;
  occurred_on: string | null;
  amount_cents: number | null;
  linked_by: string;
}

export async function listTripExpenses({ q, ctx }: ServiceDeps, tripId: string): Promise<TripExpenseRow[]> {
  return q.query<TripExpenseRow>(
    `select e.id, e.transaction_id, e.category, x.description, to_char(x.occurred_on, 'YYYY-MM-DD') as occurred_on,
            case when x.kind = 'refund' then -x.amount_cents else x.amount_cents end as amount_cents, e.linked_by
     from trip_expenses e left join transactions x on x.id = e.transaction_id and x.deleted_at is null
     where e.trip_id = $1 and e.workspace_id = $2 order by x.occurred_on desc nulls last, e.created_at desc limit 500`,
    [tripId, ctx.workspaceId],
  );
}

/** Lançamentos do usuário candidatos a vincular (despesas visíveis, ainda sem viagem, próximos das datas). */
export async function linkableTransactions({ q, ctx }: ServiceDeps, trip: Pick<TripRow, "starts_on" | "ends_on">): Promise<{ id: string; description: string; occurred_on: string; amount_cents: number }[]> {
  return q.query(
    `select x.id, x.description, to_char(x.occurred_on, 'YYYY-MM-DD') as occurred_on, x.amount_cents
     from transactions x
     where x.workspace_id = $1 and x.deleted_at is null and x.kind in ('expense', 'refund') and x.status not in ('cancelled', 'reversed')
       and app.can_write(x.workspace_id, x.visibility, x.owner_id)
       and x.occurred_on between $2::date - 90 and $3::date + 30
       and not exists (select 1 from trip_expenses e where e.transaction_id = x.id)
     order by x.occurred_on desc limit 50`,
    [ctx.workspaceId, trip.starts_on, trip.ends_on],
  );
}

export async function linkExpense({ q, ctx }: ServiceDeps, tripId: string, transactionId: string, category: string): Promise<void> {
  if (!isTripCategory(category)) throw new DomainError("invalid", "Categoria inválida.");
  await guarded(async () => {
    await q.query(
      "insert into trip_expenses (trip_id, workspace_id, transaction_id, category, linked_by) values ($1, $2, $3, $4, $5)",
      [tripId, ctx.workspaceId, transactionId, category, ctx.userId],
    );
  }, "Sem permissão: vincule apenas lançamentos que você pode editar, em viagens que você edita.");
}

export async function unlinkExpense({ q, ctx }: ServiceDeps, linkId: string): Promise<boolean> {
  const rows = await q.query("delete from trip_expenses where id = $1 and workspace_id = $2 returning id", [linkId, ctx.workspaceId]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------------
// Checklist (documentos, mala…) com documento vinculado opcional

export interface ChecklistItem {
  id: string;
  section: ChecklistSection;
  label: string;
  document_id: string | null;
  document_name: string | null;
  checked_at: Date | null;
  checked_by_name: string | null;
}

export async function listChecklist({ q, ctx }: ServiceDeps, tripId: string): Promise<ChecklistItem[]> {
  // document_name vem da RLS de documents: documento privado de outra pessoa aparece sem nome.
  return q.query<ChecklistItem>(
    `select c.id, c.section, c.label, c.document_id, coalesce(d.title, d.file_name) as document_name, c.checked_at,
            nullif(split_part(coalesce(public.member_display_name(c.checked_by), ''), ' ', 1), '') as checked_by_name
     from trip_checklist_items c left join documents d on d.id = c.document_id and d.deleted_at is null
     where c.trip_id = $1 and c.workspace_id = $2 order by c.section, c.checked_at nulls first, c.created_at limit 500`,
    [tripId, ctx.workspaceId],
  );
}

export async function addChecklistItem(
  { q, ctx }: ServiceDeps,
  tripId: string,
  input: { label: string; section?: string; documentId?: string | null },
): Promise<string> {
  const label = clean(input.label);
  if (!label || label.length > 120) throw new DomainError("invalid", "Descreva o item (até 120 caracteres).");
  const section = (input.section ?? "other") as ChecklistSection;
  if (!CHECKLIST_SECTIONS.includes(section)) throw new DomainError("invalid", "Seção inválida.");
  return guarded(async () => {
    const rows = await q.query<{ id: string }>(
      `insert into trip_checklist_items (trip_id, workspace_id, created_by, section, label, document_id)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [tripId, ctx.workspaceId, ctx.userId, section, label, input.documentId ?? null],
    );
    return rows[0].id;
  });
}

export async function setChecklistChecked({ q, ctx }: ServiceDeps, id: string, checked: boolean): Promise<void> {
  const rows = await q.query(
    "update trip_checklist_items set checked_at = case when $3 then coalesce(checked_at, now()) else null end where id = $1 and workspace_id = $2 returning id",
    [id, ctx.workspaceId, checked],
  );
  if (!rows.length) throw new DomainError("not_found", "Item não encontrado ou sem permissão.");
}

export async function removeChecklistItem({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("delete from trip_checklist_items where id = $1 and workspace_id = $2 returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

/** Documentos do workspace (visíveis ao usuário) para vincular no checklist. */
export async function linkableDocuments({ q, ctx }: ServiceDeps): Promise<{ id: string; name: string; kind: string }[]> {
  return q.query(
    `select id, coalesce(title, file_name) as name, kind from documents
     where workspace_id = $1 and deleted_at is null order by (kind in ('passport', 'id', 'driver_license', 'insurance')) desc, created_at desc limit 100`,
    [ctx.workspaceId],
  );
}

/** Itens sugeridos (o usuário escolhe adicionar; nada é criado automaticamente). */
export const CHECKLIST_SUGGESTIONS: { section: ChecklistSection; label: string }[] = [
  { section: "documents", label: "Documento de identidade / passaporte" },
  { section: "documents", label: "Comprovante de reservas" },
  { section: "documents", label: "Seguro viagem" },
  { section: "luggage", label: "Carregadores e adaptador de tomada" },
  { section: "luggage", label: "Remédios de uso contínuo" },
  { section: "tasks", label: "Avisar o banco sobre a viagem" },
];
