import { DomainError, type ServiceDeps } from "../context";

export const MEMORY_CATEGORIES = ["preference", "routine", "person", "goal", "work", "health", "other"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export const MEMORY_LABEL: Record<MemoryCategory, string> = {
  preference: "Preferência", routine: "Rotina", person: "Pessoa", goal: "Objetivo", work: "Trabalho", health: "Saúde", other: "Outro",
};
const MAX_MEMORIES = 300;

export interface MemoryRow {
  id: string;
  category: MemoryCategory;
  content: string;
  source: "user" | "ai_confirmed" | "import";
  pinned: boolean;
  last_used_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Texto que parece credencial/dado sensível não vira memória (o assistente não deve guardar senhas, cartões etc.). */
export function looksSensitive(text: string): boolean {
  return /(senha|password|\bpin\b|cvv|token|chave pix|api[_ -]?key)/i.test(text)
    || /\b(?:\d[ .-]?){13,19}\b/.test(text) // número de cartão
    || /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(text); // CPF
}

function clean(content: string): string {
  const c = content.trim().replace(/\s+/g, " ");
  if (c.length < 3 || c.length > 500) throw new DomainError("invalid", "A memória deve ter de 3 a 500 caracteres.");
  if (looksSensitive(c)) throw new DomainError("invalid", "Por segurança, o App Assessor não guarda senhas, cartões, CPF ou chaves.");
  return c;
}

export async function listMemories({ q, ctx }: ServiceDeps, f: { category?: MemoryCategory; search?: string } = {}): Promise<MemoryRow[]> {
  const like = f.search?.trim() ? `%${f.search.trim().slice(0, 80).replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return q.query<MemoryRow>(
    `select id, category, content, source, pinned, last_used_at, created_at, updated_at from ai_memories
     where workspace_id = $1 and owner_id = $2 and ($3::text is null or category = $3) and ($4::text is null or content ilike $4 escape '\\')
     order by pinned desc, updated_at desc limit ${MAX_MEMORIES}`,
    [ctx.workspaceId, ctx.userId, f.category ?? null, like],
  );
}

export async function addMemory(deps: ServiceDeps, input: { category: MemoryCategory; content: string; source?: MemoryRow["source"]; sourceMessageId?: string | null }) {
  if (!MEMORY_CATEGORIES.includes(input.category)) throw new DomainError("invalid", "Categoria inválida.");
  const content = clean(input.content);
  const { q, ctx } = deps;
  const [{ n }] = await q.query<{ n: number }>("select count(*)::int as n from ai_memories where workspace_id = $1 and owner_id = $2", [ctx.workspaceId, ctx.userId]);
  if (n >= MAX_MEMORIES) throw new DomainError("limit", `Limite de ${MAX_MEMORIES} memórias atingido. Exclua as que não usa mais.`);
  // Mesmo fato (ignorando caixa/espaços) não duplica: atualiza a data.
  const [dup] = await q.query<{ id: string }>(
    "select id from ai_memories where workspace_id = $1 and owner_id = $2 and lower(content) = lower($3)", [ctx.workspaceId, ctx.userId, content],
  );
  if (dup) {
    await q.query("update ai_memories set updated_at = now(), category = $2 where id = $1", [dup.id, input.category]);
    return { id: dup.id, created: false };
  }
  const [row] = await q.query<{ id: string }>(
    "insert into ai_memories (workspace_id, owner_id, category, content, source, source_message_id) values ($1, $2, $3, $4, $5, $6) returning id",
    [ctx.workspaceId, ctx.userId, input.category, content, input.source ?? "user", input.sourceMessageId ?? null],
  );
  return { id: row.id, created: true };
}

export async function updateMemory({ q, ctx }: ServiceDeps, id: string, patch: { content?: string; category?: MemoryCategory; pinned?: boolean }) {
  if (patch.category && !MEMORY_CATEGORIES.includes(patch.category)) throw new DomainError("invalid", "Categoria inválida.");
  const content = patch.content !== undefined ? clean(patch.content) : null;
  const rows = await q.query(
    `update ai_memories set content = coalesce($3, content), category = coalesce($4, category), pinned = coalesce($5, pinned)
     where id = $1 and workspace_id = $2 and owner_id = $6 returning id`,
    [id, ctx.workspaceId, content, patch.category ?? null, patch.pinned ?? null, ctx.userId],
  );
  if (!rows.length) throw new DomainError("not_found", "Memória não encontrada.");
}

export async function deleteMemory({ q, ctx }: ServiceDeps, id: string) {
  const rows = await q.query("delete from ai_memories where id = $1 and workspace_id = $2 and owner_id = $3 returning id", [id, ctx.workspaceId, ctx.userId]);
  return rows.length > 0;
}

/** "Esquecer tudo" deste workspace (LGPD: exclusão a pedido do titular). */
export async function clearMemories({ q, ctx }: ServiceDeps) {
  const rows = await q.query("delete from ai_memories where workspace_id = $1 and owner_id = $2 returning id", [ctx.workspaceId, ctx.userId]);
  return rows.length;
}

export async function exportMemories(deps: ServiceDeps) {
  const rows = await listMemories(deps);
  return rows.map((r) => ({ categoria: MEMORY_LABEL[r.category], memoria: r.content, origem: r.source, fixada: r.pinned, criada_em: new Date(r.created_at).toISOString() }));
}

/**
 * Recuperação para o contexto da conversa: fixadas sempre; demais por relevância textual (full-text em português)
 * ao pedido atual, limitadas. Marca uso para o titular ver o que foi aproveitado.
 */
export async function recallMemories({ q, ctx }: ServiceDeps, text: string | undefined, limit = 8): Promise<MemoryRow[]> {
  const query = (text ?? "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter((w) => w.length > 2).slice(0, 12).join(" | ");
  const rows = await q.query<MemoryRow>(
    `select id, category, content, source, pinned, last_used_at, created_at, updated_at from ai_memories
     where workspace_id = $1 and owner_id = $2
     order by pinned desc,
       case when $3 = '' then 0 else ts_rank(to_tsvector('portuguese', content), to_tsquery('portuguese', $3)) end desc,
       updated_at desc
     limit $4`,
    [ctx.workspaceId, ctx.userId, query, limit],
  );
  if (rows.length) await q.query("update ai_memories set last_used_at = now() where id = any($1::uuid[])", [rows.map((r) => r.id)]);
  return rows;
}
