import type { Queryable } from "@/lib/db/types";
import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";

/**
 * Biblioteca de documentos (DOC-02): pastas, tipo/vencimento com alerta e busca textual sob RLS.
 * Tudo que é do usuário roda em db.asUser; a geração de alertas (job) roda como serviço filtrando
 * cada documento pelo próprio workspace/dono.
 */

export { DOCUMENT_KINDS, DOCUMENT_KIND_LABEL, isDocumentKind, type DocumentKind } from "@/lib/document-kinds";
import { isDocumentKind, type DocumentKind } from "@/lib/document-kinds";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 1900 && y <= 2200;
}

// ---------------------------------------------------------------------------------------------------
// Vencimento (função pura)

export type ExpiryState = "none" | "ok" | "expiring" | "expired";

/** Estado do vencimento em relação a `today` (YYYY-MM-DD local). `daysLeft` negativo = vencido há N dias. */
export function expiryState(expiresOn: string | null, alertDaysBefore: number | null, today: string): { state: ExpiryState; daysLeft: number | null } {
  if (!expiresOn) return { state: "none", daysLeft: null };
  const toUtc = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const daysLeft = Math.round((toUtc(expiresOn) - toUtc(today)) / 86_400_000);
  if (daysLeft < 0) return { state: "expired", daysLeft };
  const window = alertDaysBefore ?? 30;
  return { state: daysLeft <= window ? "expiring" : "ok", daysLeft };
}

export function describeExpiry(daysLeft: number | null): string {
  if (daysLeft === null) return "";
  if (daysLeft === 0) return "vence hoje";
  if (daysLeft === 1) return "vence amanhã";
  if (daysLeft > 1) return `vence em ${daysLeft} dias`;
  if (daysLeft === -1) return "venceu ontem";
  return `venceu há ${-daysLeft} dias`;
}

// ---------------------------------------------------------------------------------------------------
// Pastas

export interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  visibility: "private" | "workspace";
  owner_id: string;
  document_count: number;
}

export async function listFolders({ q, ctx }: ServiceDeps): Promise<FolderRow[]> {
  return q.query<FolderRow>(
    `select f.id, f.name, f.parent_id, f.visibility, f.owner_id,
       (select count(*) from documents d where d.folder_id = f.id and d.deleted_at is null)::int as document_count
     from document_folders f where f.workspace_id = $1 order by app.fold_pt(f.name) limit 500`,
    [ctx.workspaceId],
  );
}

/** Ordena pastas em árvore (pai antes dos filhos) com profundidade, para exibição indentada. */
export function folderTree<T extends { id: string; parent_id: string | null; name: string }>(folders: T[]): (T & { depth: number })[] {
  const ids = new Set(folders.map((f) => f.id));
  const children = new Map<string | null, T[]>();
  for (const f of folders) {
    // Pai invisível para este usuário (ex.: privado de outra pessoa) => trata como raiz.
    const key = f.parent_id && ids.has(f.parent_id) ? f.parent_id : null;
    children.set(key, [...(children.get(key) ?? []), f]);
  }
  const out: (T & { depth: number })[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const f of children.get(parent) ?? []) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push({ ...f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Mensagens das funções de integridade (migration 20261130000301) repassadas ao usuário como estão. */
const FOLDER_GUARD_MESSAGES = [
  "Pasta de destino indisponível",
  "Pasta compartilhada não pode ficar dentro de uma pasta privada",
  "Uma pasta não pode ficar dentro dela mesma",
  "Limite de 6 níveis de pastas",
  "A pasta contém itens de outras pessoas ou subpastas compartilhadas; não pode virar privada",
  "A pasta não pode mudar de workspace",
  "Pasta indisponível",
  "Pasta privada só guarda documentos do próprio dono",
];

function guardMessage(e: unknown): string | undefined {
  const msg = e instanceof Error ? e.message : "";
  return FOLDER_GUARD_MESSAGES.find((m) => msg.includes(m));
}

function mapFolderError(e: unknown): never {
  const msg = e instanceof Error ? e.message : "";
  if (/document_folders_name_uidx|duplicate key/.test(msg)) throw new DomainError("conflict", "Já existe uma pasta com esse nome aqui.");
  const known = guardMessage(e);
  if (known) throw new DomainError("invalid", `${known}.`);
  if (/row-level security/.test(msg)) throw new DomainError("forbidden", "Sem permissão para alterar pastas neste workspace.");
  if (/check constraint/.test(msg)) throw new DomainError("invalid", "Dados da pasta inválidos.");
  throw e;
}

export async function createFolder(
  { q, ctx }: ServiceDeps,
  input: { name: string; parentId?: string | null; visibility?: "private" | "workspace" },
): Promise<string> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > 80) throw new DomainError("invalid", "Nome da pasta obrigatório (até 80 caracteres).");
  try {
    const [row] = await q.query<{ id: string }>(
      "insert into document_folders (workspace_id, owner_id, parent_id, visibility, name) values ($1, $2, $3, $4, $5) returning id",
      [ctx.workspaceId, ctx.userId, input.parentId ?? null, input.visibility ?? "private", name],
    );
    return row.id;
  } catch (e) {
    return mapFolderError(e);
  }
}

export async function updateFolder(
  { q, ctx }: ServiceDeps,
  id: string,
  input: { name?: string; parentId?: string | null; visibility?: "private" | "workspace" },
): Promise<void> {
  const name = input.name?.trim().replace(/\s+/g, " ");
  if (name !== undefined && (!name || name.length > 80)) throw new DomainError("invalid", "Nome da pasta obrigatório (até 80 caracteres).");
  try {
    const rows = await q.query(
      `update document_folders set
         name = coalesce($3, name),
         parent_id = case when $4::boolean then $5::uuid else parent_id end,
         visibility = coalesce($6, visibility)
       where id = $1 and workspace_id = $2 returning id`,
      [id, ctx.workspaceId, name ?? null, input.parentId !== undefined, input.parentId ?? null, input.visibility ?? null],
    );
    if (!rows.length) throw new DomainError("not_found", "Pasta não encontrada ou sem permissão.");
  } catch (e) {
    if (e instanceof DomainError) throw e;
    mapFolderError(e);
  }
}

/** Exclui a pasta: documentos voltam para "sem pasta" e subpastas sobem para a raiz (nada é apagado). */
export async function deleteFolder({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("delete from document_folders where id = $1 and workspace_id = $2 returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------------
// Documentos: metadados, mover, listar

export interface LibraryDocument {
  id: string;
  title: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  kind: string;
  status: string;
  owner_id: string;
  visibility: "private" | "workspace";
  folder_id: string | null;
  expires_on: string | null;
  alert_days_before: number | null;
  created_at: Date;
  expiry: { state: ExpiryState; daysLeft: number | null };
}

type RawDoc = Omit<LibraryDocument, "expiry">;
const DOC_COLS = `d.id, d.title, d.file_name, d.mime_type, d.size_bytes, d.kind, d.status, d.owner_id, d.visibility, d.folder_id,
  to_char(d.expires_on, 'YYYY-MM-DD') as expires_on, d.alert_days_before, d.created_at`;

export type LibraryFilter = "all" | "expiring" | "expired" | "with_expiry";

export async function listLibrary(
  { q, ctx }: ServiceDeps,
  opts: { folderId?: string | null | "none"; filter?: LibraryFilter } = {},
): Promise<LibraryDocument[]> {
  const today = localDateString(ctx.now, ctx.timezone);
  const filter = opts.filter ?? "all";
  const rows = await q.query<RawDoc>(
    `select ${DOC_COLS} from documents d
     where d.workspace_id = $1 and d.deleted_at is null
       and ($2::text is null or ($2 = 'none' and d.folder_id is null) or d.folder_id::text = $2)
       and case $3
             when 'expired' then d.expires_on < $4::date
             when 'expiring' then d.expires_on >= $4::date and d.expires_on <= $4::date + coalesce(d.alert_days_before, 30)
             when 'with_expiry' then d.expires_on is not null
             else true end
     order by case when $3 = 'all' then null else d.expires_on end nulls last, d.created_at desc
     limit 300`,
    [ctx.workspaceId, opts.folderId ?? null, filter, today],
  );
  return rows.map((r) => ({ ...r, expiry: expiryState(r.expires_on, r.alert_days_before, today) }));
}

export async function expirySummary({ q, ctx }: ServiceDeps): Promise<{ expiring: number; expired: number }> {
  const today = localDateString(ctx.now, ctx.timezone);
  const [row] = await q.query<{ expiring: number; expired: number }>(
    `select count(*) filter (where expires_on >= $2::date and expires_on <= $2::date + coalesce(alert_days_before, 30))::int as expiring,
            count(*) filter (where expires_on < $2::date)::int as expired
     from documents where workspace_id = $1 and deleted_at is null and expires_on is not null`,
    [ctx.workspaceId, today],
  );
  return row ?? { expiring: 0, expired: 0 };
}

export async function updateDocumentMeta(
  { q, ctx }: ServiceDeps,
  id: string,
  input: { title?: string | null; kind?: string; expiresOn?: string | null; alertDaysBefore?: number | null },
): Promise<void> {
  const title = input.title === undefined ? undefined : input.title?.trim().replace(/\s+/g, " ") || null;
  if (title && title.length > 120) throw new DomainError("invalid", "Título com até 120 caracteres.");
  if (input.kind !== undefined && !isDocumentKind(input.kind)) throw new DomainError("invalid", "Tipo de documento inválido.");
  if (input.expiresOn && !validDate(input.expiresOn)) throw new DomainError("invalid", "Data de vencimento inválida.");
  const alert = input.alertDaysBefore;
  if (alert !== undefined && alert !== null && (!Number.isInteger(alert) || alert < 0 || alert > 365)) {
    throw new DomainError("invalid", "Aviso deve ser de 0 a 365 dias antes do vencimento.");
  }
  const rows = await q.query(
    `update documents set
       title = case when $3::boolean then $4 else title end,
       kind = coalesce($5, kind),
       expires_on = case when $6::boolean then $7::date else expires_on end,
       alert_days_before = case when $8::boolean then $9::int else alert_days_before end
     where id = $1 and workspace_id = $2 and deleted_at is null returning id`,
    [id, ctx.workspaceId, title !== undefined, title ?? null, input.kind ?? null,
      input.expiresOn !== undefined, input.expiresOn || null, alert !== undefined, alert ?? null],
  );
  if (!rows.length) throw new DomainError("not_found", "Documento não encontrado ou sem permissão para editar.");
}

export async function moveDocument({ q, ctx }: ServiceDeps, id: string, folderId: string | null): Promise<void> {
  try {
    const rows = await q.query(
      "update documents set folder_id = $3 where id = $1 and workspace_id = $2 and deleted_at is null returning id",
      [id, ctx.workspaceId, folderId],
    );
    if (!rows.length) throw new DomainError("not_found", "Documento não encontrado ou sem permissão para mover.");
  } catch (e) {
    if (e instanceof DomainError) throw e;
    const known = guardMessage(e);
    if (known) throw new DomainError("invalid", `${known}.`);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------
// Busca textual (full-text em português + fallback ILIKE escapado), sempre sob RLS do usuário.

export interface DocumentSearchHit extends LibraryDocument {
  rank: number;
  matched: "fulltext" | "substring";
}

/** Escapa curingas do LIKE (\, %, _) para o termo ser tratado como texto literal. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function normalizeSearchTerm(raw: string): string {
  // Remove caracteres de controle e espaços extras; limita o tamanho.
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export async function searchDocuments({ q, ctx }: ServiceDeps, rawTerm: string, limit = 30): Promise<DocumentSearchHit[]> {
  const term = normalizeSearchTerm(rawTerm);
  if (term.length < 2) return [];
  const today = localDateString(ctx.now, ctx.timezone);
  const n = Math.min(Math.max(limit, 1), 50);
  // plainto_tsquery: sem operadores do usuário (|, !, :*); termo normalizado sem acento como a coluna.
  const rows = await q.query<RawDoc & { rank: number; fts: boolean }>(
    `with query as (select plainto_tsquery('portuguese', app.fold_pt($2)) as tsq, '%' || app.fold_pt($3) || '%' as pat)
     select ${DOC_COLS},
       (d.search_vector @@ query.tsq) as fts,
       ts_rank(d.search_vector, query.tsq)::float8 as rank
     from documents d, query
     where d.workspace_id = $1 and d.deleted_at is null
       and (d.search_vector @@ query.tsq or d.search_text ilike query.pat escape '\\')
     order by (d.search_vector @@ query.tsq) desc, rank desc, d.created_at desc
     limit $4`,
    [ctx.workspaceId, term, escapeLike(term), n],
  );
  return rows.map(({ fts, rank, ...r }) => ({
    ...r,
    rank: Number(rank) || 0,
    matched: fts ? "fulltext" : "substring",
    expiry: expiryState(r.expires_on, r.alert_days_before, today),
  }));
}

// ---------------------------------------------------------------------------------------------------
// Busca semântica: adaptador preparado; depende de embeddings (BLK-04 — GEMINI_API_KEY) e de índice
// vetorial que ainda não existem. Nunca simula resultados.

export interface SemanticDocumentSearch {
  readonly model: string;
  search(deps: ServiceDeps, query: string, limit: number): Promise<{ documentId: string; score: number }[]>;
}

export type SemanticSearchStatus = { available: true; engine: SemanticDocumentSearch } | { available: false; reason: string };

export function semanticSearchStatus(): SemanticSearchStatus {
  return {
    available: false,
    reason: "Busca semântica não configurada: requer embeddings (GEMINI_API_KEY, BLK-04) e índice vetorial dos documentos.",
  };
}

// ---------------------------------------------------------------------------------------------------
// Alertas de vencimento (job). Uma notificação por documento + data de vencimento + janela:
//   "upcoming": entre (vencimento − antecedência) e a véspera;
//   "due": no dia do vencimento até 7 dias depois (avisa quem ainda não tinha sido avisado ou que venceu).
// Dedupe por notification_outbox (user_id, dedupe_key): reexecuções não duplicam; mudar a data gera novo aviso.

export const EXPIRED_GRACE_DAYS = 7;

export interface ExpiryAlertResult {
  scanned: number;
  created: number;
}

/** Executar com conexão de serviço (job). `now` injetado para teste determinístico. */
export async function generateExpiryAlerts(q: Queryable, now: Date, limit = 5000): Promise<ExpiryAlertResult> {
  const rows = await q.query<{ scanned: number; created: number }>(
    `with candidates as (
       select d.id, d.workspace_id, d.owner_id, d.expires_on, d.alert_days_before,
              coalesce(d.title, d.file_name) as label, d.kind,
              (($1::timestamptz) at time zone coalesce(nullif(p.timezone, ''), w.timezone, 'America/Sao_Paulo'))::date as today
       from documents d
       join workspaces w on w.id = d.workspace_id and w.deleted_at is null
       join workspace_members m on m.workspace_id = d.workspace_id and m.user_id = d.owner_id
       left join profiles p on p.id = d.owner_id
       where d.deleted_at is null and d.expires_on is not null and d.alert_days_before is not null
         and d.expires_on between ($1::timestamptz)::date - ${EXPIRED_GRACE_DAYS + 1} and ($1::timestamptz)::date + 366
       order by d.expires_on
       limit $2
     ), windows as (
       select c.*, (c.expires_on - c.today) as days_left,
              case when c.today >= c.expires_on then 'due'
                   when c.today >= c.expires_on - c.alert_days_before then 'upcoming' end as win
       from candidates c
       where c.today <= c.expires_on + ${EXPIRED_GRACE_DAYS}
     ), inserted as (
       insert into notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key, data)
       select x.workspace_id, x.owner_id,
              case x.win when 'due' then 'document.expired' else 'document.expiring' end,
              case when x.days_left < 0 then 'Documento vencido'
                   when x.days_left = 0 then 'Documento vence hoje'
                   else 'Documento perto do vencimento' end,
              left(x.label, 80) || case
                when x.days_left < 0 then ' venceu em ' || to_char(x.expires_on, 'DD/MM/YYYY') || '.'
                when x.days_left = 0 then ' vence hoje (' || to_char(x.expires_on, 'DD/MM/YYYY') || ').'
                when x.days_left = 1 then ' vence amanhã (' || to_char(x.expires_on, 'DD/MM/YYYY') || ').'
                else ' vence em ' || x.days_left || ' dias (' || to_char(x.expires_on, 'DD/MM/YYYY') || ').' end,
              '{dashboard}',
              'doc-expiry:' || x.id::text || ':' || to_char(x.expires_on, 'YYYY-MM-DD') || ':' || x.win,
              jsonb_build_object('documentId', x.id, 'expiresOn', to_char(x.expires_on, 'YYYY-MM-DD'), 'window', x.win, 'href', '/app/documentos?filtro=' || case x.win when 'due' then 'vencidos' else 'vencendo' end)
       from windows x
       where x.win is not null
       on conflict (user_id, dedupe_key) do nothing
       returning 1
     )
     select (select count(*) from windows where win is not null)::int as scanned, (select count(*) from inserted)::int as created`,
    [now, limit],
  );
  return rows[0] ?? { scanned: 0, created: 0 };
}
