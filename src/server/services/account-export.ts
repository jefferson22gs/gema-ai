import type { Queryable } from "@/lib/db/types";

/**
 * Portabilidade (LGPD art. 18, V). Exporta TODOS os registros pessoais do titular, descobrindo as tabelas pelo
 * catálogo do Postgres em vez de uma lista fixa — tabela nova com `owner_id`/`user_id` entra automaticamente
 * (um teste garante que nenhuma fica de fora sem justificativa).
 *
 * Roda com service role porque parte dos dados do titular não é legível pelo cliente (ex.: uso de IA), mas
 * TODA consulta filtra pela coluna de titularidade = id do titular. Segredos nunca saem: hashes de token/código,
 * tokens OAuth cifrados e endpoints de push são omitidos.
 */
// Ordem = prioridade: titularidade primeiro; autoria (`actor_id`/`author_id`) só quando a tabela não tem titular —
// antes, ações da IA e comentários/notas que o titular escreveu ficavam fora da exportação (HML-02 #8).
const OWNER_COLUMNS = ["owner_id", "user_id", "author_id", "actor_id"] as const;

/** Tabelas que têm coluna de titular mas não são exportadas, com o motivo (revisado no teste). */
export const EXPORT_EXCLUDED: Record<string, string> = {
  encrypted_oauth_tokens: "Tokens de acesso cifrados de provedores (segredo, não é dado do titular).",
  oauth_states: "Estado temporário de login OAuth (segredo de uso único).",
  idempotency_keys: "Cache técnico de 24 h de respostas a reenvios.",
  rate_limits: "Contadores técnicos de limite de requisições.",
  platform_admins: "Papel interno da plataforma.",
  audit_logs: "Trilha de auditoria de segurança: pode citar dados de outros membros; fornecida sob pedido ao encarregado (DPO) após revisão (BLK-11).",
};

/** Colunas omitidas em qualquer tabela (segredos ou material criptográfico). */
const SECRET_COLUMN = /(^|_)(hash|secret|token|ciphertext|iv|auth_tag|p256dh|auth)$/;

export interface ExportTable {
  table: string;
  column: (typeof OWNER_COLUMNS)[number];
}

export async function exportableTables(q: Queryable): Promise<ExportTable[]> {
  const rows = await q.query<{ table_name: string; column_name: (typeof OWNER_COLUMNS)[number] }>(
    `select distinct on (c.table_name) c.table_name, c.column_name
     from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = any($1::text[])
     order by c.table_name, array_position($1::text[], c.column_name::text)`,
    [[...OWNER_COLUMNS]],
  );
  return rows.filter((r) => !(r.table_name in EXPORT_EXCLUDED)).map((r) => ({ table: r.table_name, column: r.column_name }));
}

/**
 * Colunas que, numa tabela de AUTORIA, podem trazer dados de outros membros (revisão HML-02 #8): o resultado de uma
 * ferramenta pode listar lançamentos compartilhados do workspace. O titular recebe o que ELE pediu (ferramenta,
 * argumentos, status), não a resposta com dados alheios.
 */
const THIRD_PARTY_COLUMNS: Record<string, readonly string[]> = { ai_tool_executions: ["result"] };

async function safeColumns(q: Queryable, table: string): Promise<string[]> {
  const cols = await q.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
    [table],
  );
  const thirdParty = THIRD_PARTY_COLUMNS[table] ?? [];
  // Vetores gerados de busca (tsvector) não são dado do titular; o texto original já vai junto.
  return cols
    .filter((c) => !SECRET_COLUMN.test(c.column_name) && c.data_type !== "tsvector" && !thirdParty.includes(c.column_name))
    .map((c) => c.column_name);
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

export async function buildAccountExport(q: Queryable, userId: string, now = new Date()) {
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const t of await exportableTables(q)) {
    const cols = await safeColumns(q, t.table);
    const rows = await q.query(`select ${cols.map(ident).join(", ")} from public.${ident(t.table)} where ${ident(t.column)} = $1`, [userId]);
    if (rows.length) {
      tables[t.table] = rows;
      counts[t.table] = rows.length;
    }
  }
  const [profile] = await q.query("select * from profiles where id = $1", [userId]);
  const files = await q.query<{ id: string; file_name: string; storage_path: string; size_bytes: number }>(
    "select id, file_name, storage_path, size_bytes from documents where owner_id = $1 and deleted_at is null order by created_at", [userId],
  );
  return {
    format: "gema-ai-export/v2",
    exported_at: now.toISOString(),
    notice: "Dados pessoais do titular em todas as áreas do App Assessor. Arquivos enviados são baixados individualmente pelos links em 'files' (válidos por 1 hora).",
    profile,
    counts,
    tables,
    files: files.map((f) => ({ id: f.id, file_name: f.file_name, size_bytes: Number(f.size_bytes), storage_path: f.storage_path })),
    excluded: EXPORT_EXCLUDED,
  };
}
