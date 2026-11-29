import { DomainError, type ServiceDeps } from "../context";

export interface ShoppingListRow {
  id: string;
  name: string;
  visibility: "private" | "workspace";
  owner_id: string;
  open_count: number;
  checked_count: number;
}

export interface ShoppingItemRow {
  id: string;
  list_id: string;
  name: string;
  quantity: string | null;
  unit: string | null;
  category: string | null;
  checked_at: Date | null;
  added_by_name: string | null;
  checked_by_name: string | null;
}

export async function listShoppingLists({ q, ctx }: ServiceDeps): Promise<ShoppingListRow[]> {
  return q.query<ShoppingListRow>(
    `select l.id, l.name, l.visibility, l.owner_id,
       count(i.id) filter (where i.checked_at is null)::int as open_count,
       count(i.id) filter (where i.checked_at is not null)::int as checked_count
     from shopping_lists l left join shopping_items i on i.list_id = l.id
     where l.workspace_id = $1 and l.archived_at is null group by l.id order by l.created_at`,
    [ctx.workspaceId],
  );
}

export async function createShoppingList(deps: ServiceDeps, input: { name: string; visibility?: "private" | "workspace" }): Promise<string> {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new DomainError("invalid", "Nome da lista obrigatório (até 80 caracteres).");
  const [row] = await deps.q.query<{ id: string }>(
    "insert into shopping_lists (workspace_id, owner_id, name, visibility) values ($1, $2, $3, $4) returning id",
    [deps.ctx.workspaceId, deps.ctx.userId, name, input.visibility ?? "workspace"],
  );
  return row.id;
}

export async function archiveShoppingList({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("update shopping_lists set archived_at = now() where id = $1 and workspace_id = $2 and archived_at is null returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

export async function listShoppingItems({ q, ctx }: ServiceDeps, listId: string): Promise<ShoppingItemRow[]> {
  return q.query<ShoppingItemRow>(
    `select i.id, i.list_id, i.name, i.quantity::text, i.unit, i.category, i.checked_at,
       nullif(split_part(coalesce(public.member_display_name(i.added_by), ''), ' ', 1), '') as added_by_name,
       nullif(split_part(coalesce(public.member_display_name(i.checked_by), ''), ' ', 1), '') as checked_by_name
     from shopping_items i
     where i.list_id = $1 and i.workspace_id = $2
     order by i.checked_at nulls first, coalesce(i.category, 'zzz'), i.created_at limit 500`,
    [listId, ctx.workspaceId],
  );
}

/** Interpreta "2 kg arroz", "leite x3", "3 pães" → nome + quantidade + unidade. */
export function parseItemText(raw: string): { name: string; quantity: number | null; unit: string | null } {
  const text = raw.trim().replace(/\s+/g, " ");
  let m = text.match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml|un|und|pct|cx|dz|lata|latas)?\.?\s+(.+)$/i);
  if (m) return { name: m[3], quantity: Number(m[1].replace(",", ".")), unit: m[2]?.toLowerCase() ?? null };
  m = text.match(/^(.+?)\s+x\s?(\d+(?:[.,]\d+)?)$/i);
  if (m) return { name: m[1], quantity: Number(m[2].replace(",", ".")), unit: null };
  return { name: text, quantity: null, unit: null };
}

/**
 * Adiciona itens (um por linha ou separados por vírgula). Item pendente igual não duplica: soma a quantidade
 * quando as unidades batem, senão mantém o existente.
 */
export async function addShoppingItems(deps: ServiceDeps, listId: string, text: string, category?: string | null): Promise<{ added: number; merged: number }> {
  const { q, ctx } = deps;
  const parts = text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new DomainError("invalid", "Informe ao menos um item.");
  if (parts.length > 50) throw new DomainError("invalid", "Máximo de 50 itens por vez.");
  const [list] = await q.query("select 1 from shopping_lists where id = $1 and workspace_id = $2 and archived_at is null", [listId, ctx.workspaceId]);
  if (!list) throw new DomainError("not_found", "Lista não encontrada.");
  let added = 0;
  let merged = 0;
  for (const part of parts) {
    const item = parseItemText(part);
    if (item.name.length > 120) throw new DomainError("invalid", `Item muito longo: "${item.name.slice(0, 30)}…".`);
    const rows = await q.query<{ inserted: boolean }>(
      `insert into shopping_items (list_id, workspace_id, added_by, name, name_key, quantity, unit, category)
       values ($1, $2, $3, $4, '', $5, $6, $7)
       on conflict (list_id, name_key) where checked_at is null do update set
         quantity = case when shopping_items.unit is not distinct from excluded.unit and shopping_items.quantity is not null and excluded.quantity is not null
                         then least(shopping_items.quantity + excluded.quantity, 99999) else coalesce(shopping_items.quantity, excluded.quantity) end
       returning (xmax = 0) as inserted`,
      [listId, ctx.workspaceId, ctx.userId, item.name, item.quantity, item.unit, category?.trim() || null],
    );
    if (!rows.length) throw new DomainError("forbidden", "Sem permissão para editar esta lista.");
    if (rows[0].inserted) added++; else merged++;
  }
  return { added, merged };
}

export async function setItemChecked({ q, ctx }: ServiceDeps, itemId: string, checked: boolean): Promise<void> {
  try {
    const rows = await q.query(
      "update shopping_items set checked_at = case when $3 then coalesce(checked_at, now()) else null end where id = $1 and workspace_id = $2 returning id",
      [itemId, ctx.workspaceId, checked],
    );
    if (!rows.length) throw new DomainError("not_found", "Item não encontrado.");
  } catch (e) {
    // Desmarcar um item quando já existe outro igual pendente: mantém um só.
    if (e instanceof Error && /shopping_items_open_uidx|duplicate key/.test(e.message)) {
      throw new DomainError("conflict", "Este item já está pendente na lista.");
    }
    throw e;
  }
}

export async function removeShoppingItem({ q, ctx }: ServiceDeps, itemId: string): Promise<boolean> {
  const rows = await q.query("delete from shopping_items where id = $1 and workspace_id = $2 returning id", [itemId, ctx.workspaceId]);
  return rows.length > 0;
}

/** Limpa os já comprados (mantém histórico fora: compras viram lançamentos no financeiro, se o usuário quiser). */
export async function clearChecked({ q, ctx }: ServiceDeps, listId: string): Promise<number> {
  const rows = await q.query("delete from shopping_items where list_id = $1 and workspace_id = $2 and checked_at is not null returning id", [listId, ctx.workspaceId]);
  return rows.length;
}
