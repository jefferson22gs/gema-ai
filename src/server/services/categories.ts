import { DomainError, type ServiceDeps } from "../context";
import type { TxKind } from "./finance";

/**
 * Categorias próprias do workspace (lacuna F8 do benchmark). As globais seguem somente leitura; as do workspace
 * podem ser criadas, renomeadas e removidas — pelo painel ou conversando com o assistente. Nome é comparado sem
 * acento e sem caixa (não cria "Pets" e "pets" duas vezes). Excluir NÃO apaga lançamentos: eles vão para "Outros".
 */
const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const slugify = (s: string) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export interface OwnCategory { id: string; slug: string; name: string; kind: TxKind }

export async function createCategory({ q, ctx }: ServiceDeps, input: { name: string; kind: TxKind; icon?: string }): Promise<{ category: OwnCategory; created: boolean }> {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) throw new DomainError("invalid", "Nome da categoria muito curto.");
  const slug = slugify(name);
  if (!slug) throw new DomainError("invalid", "Nome da categoria inválido.");
  // Já existe (global ou do workspace) com o mesmo nome normalizado? Reaproveita em vez de duplicar.
  const existing = await q.query<OwnCategory & { workspace_id: string | null }>(
    "select id, slug, name, kind, workspace_id from categories where (workspace_id is null or workspace_id = $1) and kind = $2",
    [ctx.workspaceId, input.kind],
  );
  const same = existing.find((c) => c.slug === slug || fold(c.name) === fold(name));
  if (same) return { category: { id: same.id, slug: same.slug, name: same.name, kind: same.kind }, created: false };
  if (existing.filter((c) => c.workspace_id).length >= 200) throw new DomainError("invalid", "Limite de 200 categorias próprias atingido.");
  const [row] = await q.query<OwnCategory>(
    "insert into categories (workspace_id, slug, name, kind, icon) values ($1, $2, $3, $4, $5) returning id, slug, name, kind",
    [ctx.workspaceId, slug, name, input.kind, input.icon ?? null],
  );
  return { category: row, created: true };
}

async function findOwn({ q, ctx }: ServiceDeps, nameOrSlug: string, kind?: TxKind): Promise<OwnCategory> {
  const want = fold(nameOrSlug);
  const rows = await q.query<OwnCategory & { workspace_id: string | null }>(
    "select id, slug, name, kind, workspace_id from categories where (workspace_id is null or workspace_id = $1) and ($2::text is null or kind = $2)",
    [ctx.workspaceId, kind ?? null],
  );
  const hits = rows.filter((c) => c.slug === slugify(nameOrSlug) || fold(c.name) === want);
  if (!hits.length) throw new DomainError("not_found", `Não encontrei a categoria "${nameOrSlug}". Quer que eu crie?`);
  const own = hits.filter((c) => c.workspace_id);
  if (!own.length) throw new DomainError("invalid", `"${hits[0].name}" é uma categoria padrão e não pode ser alterada. Crie uma categoria sua.`);
  if (own.length > 1) throw new DomainError("invalid", `Há mais de uma categoria "${nameOrSlug}" (despesa e receita). Diga qual.`);
  return own[0];
}

export async function renameCategory(deps: ServiceDeps, from: string, to: string, kind?: TxKind): Promise<OwnCategory> {
  const cat = await findOwn(deps, from, kind);
  const name = to.trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) throw new DomainError("invalid", "Nome novo muito curto.");
  const slug = slugify(name);
  const clash = await deps.q.query("select 1 from categories where workspace_id = $1 and kind = $2 and slug = $3 and id <> $4", [deps.ctx.workspaceId, cat.kind, slug, cat.id]);
  if (clash.length) throw new DomainError("conflict", `Já existe uma categoria "${name}".`);
  const [row] = await deps.q.query<OwnCategory>(
    "update categories set name = $2, slug = $3, updated_at = now() where id = $1 and workspace_id = $4 returning id, slug, name, kind",
    [cat.id, name, slug, deps.ctx.workspaceId],
  );
  return row;
}

/** Remove a categoria própria; lançamentos dela passam para "Outros" (nunca são apagados). Exige papel admin (RLS). */
export async function deleteCategory(deps: ServiceDeps, nameOrSlug: string, kind?: TxKind): Promise<{ name: string; moved: number }> {
  const cat = await findOwn(deps, nameOrSlug, kind);
  const fallback = cat.kind === "expense" ? "outros-despesa" : "outros-receita";
  const [other] = await deps.q.query<{ id: string }>("select id from categories where workspace_id is null and slug = $1 and kind = $2", [fallback, cat.kind]);
  const moved = await deps.q.query("update transactions set category_id = $2 where category_id = $1 and workspace_id = $3 returning id", [cat.id, other?.id ?? null, deps.ctx.workspaceId]);
  const del = await deps.q.query("delete from categories where id = $1 and workspace_id = $2 returning id", [cat.id, deps.ctx.workspaceId]);
  if (!del.length) throw new DomainError("forbidden", "Sem permissão para excluir categorias deste workspace.");
  return { name: cat.name, moved: moved.length };
}
