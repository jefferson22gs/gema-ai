import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { listMembers } from "@/server/services/workspaces";
import { TOOLS } from "@/server/ai/tools";
import {
  addShoppingItems, archiveShoppingList, clearChecked, createShoppingList, listShoppingItems, listShoppingLists, parseItemText, removeShoppingItem, setItemChecked,
} from "@/server/services/shopping";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let mae: { id: string; personalWorkspaceId: string };
let filho: { id: string; personalWorkspaceId: string };
let visita: { id: string; personalWorkspaceId: string };
let estranho: { id: string; personalWorkspaceId: string };
let casa: string;
const ctx = (u: { id: string }, ws: string): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" });
const as = <T>(u: { id: string }, ws: string, fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) => db.asUser(u.id, (q) => fn({ q, ctx: ctx(u, ws) }));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  mae = await createUser(pg, "mae@casa.test");
  filho = await createUser(pg, "filho@casa.test");
  visita = await createUser(pg, "visita@casa.test");
  estranho = await createUser(pg, "estranho@fora.test");
  casa = await asUser(pg, mae.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  for (const [u, role] of [[filho, "family"], [visita, "viewer"]] as const) {
    const inv = await db.asUser(mae.id, (q) => createInvitation(q, { workspaceId: casa, invitedBy: mae.id, email: `${u === filho ? "filho" : "visita"}@casa.test`, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
});

describe("texto do item", () => {
  it.each([
    ["2 kg arroz", { name: "arroz", quantity: 2, unit: "kg" }],
    ["leite x3", { name: "leite", quantity: 3, unit: null }],
    ["1,5 l suco", { name: "suco", quantity: 1.5, unit: "l" }],
    ["3 pães", { name: "pães", quantity: 3, unit: null }],
    ["  papel   higiênico ", { name: "papel higiênico", quantity: null, unit: null }],
  ])("%s", (raw, out) => expect(parseItemText(raw)).toEqual(out));
});

describe("listas de compras (SHOP-01)", () => {
  let lista: string;

  it("lista compartilhada: família adiciona e marca; itens iguais não duplicam (somam quantidade)", async () => {
    lista = await as(mae, casa, (d) => createShoppingList(d, { name: "Mercado" }));
    expect(await as(mae, casa, (d) => addShoppingItems(d, lista, "2 kg arroz, leite x2\nCafé"))).toEqual({ added: 3, merged: 0 });
    expect(await as(filho, casa, (d) => addShoppingItems(d, lista, "1 kg Arroz, LEITE x1, cafe"))).toEqual({ added: 0, merged: 3 });
    const items = await as(filho, casa, (d) => listShoppingItems(d, lista));
    expect(items.map((i) => [i.name, i.quantity, i.unit])).toEqual([["arroz", "3.000", "kg"], ["leite", "3.000", null], ["Café", null, null]]);
    const cafe = items.find((i) => i.name === "Café")!;
    await as(filho, casa, (d) => setItemChecked(d, cafe.id, true));
    const after = await as(mae, casa, (d) => listShoppingItems(d, lista));
    expect(after.at(-1)).toMatchObject({ name: "Café", checked_by_name: "filho" });
    expect((await as(mae, casa, (d) => listShoppingLists(d)))[0]).toMatchObject({ open_count: 2, checked_count: 1 });
  });

  it("item comprado pode ser pedido de novo; desmarcar com duplicata pendente avisa", async () => {
    expect(await as(mae, casa, (d) => addShoppingItems(d, lista, "café"))).toEqual({ added: 1, merged: 0 });
    const checked = (await as(mae, casa, (d) => listShoppingItems(d, lista))).find((i) => i.checked_at)!;
    await expect(as(mae, casa, (d) => setItemChecked(d, checked.id, false))).rejects.toThrow(/já está pendente/);
    expect(await as(mae, casa, (d) => clearChecked(d, lista))).toBe(1);
  });

  it("visualizador lê mas não altera; estranho não vê nada", async () => {
    expect((await as(visita, casa, (d) => listShoppingItems(d, lista))).length).toBeGreaterThan(0);
    await expect(as(visita, casa, (d) => addShoppingItems(d, lista, "chocolate"))).rejects.toThrow();
    const item = (await as(visita, casa, (d) => listShoppingItems(d, lista)))[0];
    await expect(as(visita, casa, (d) => setItemChecked(d, item.id, true))).rejects.toThrow(/não encontrado/);
    expect(await as(visita, casa, (d) => removeShoppingItem(d, item.id))).toBe(false);
    expect(await as(estranho, casa, (d) => listShoppingLists(d))).toEqual([]);
    expect(await as(estranho, casa, (d) => listShoppingItems(d, lista))).toEqual([]);
    await expect(as(estranho, casa, (d) => addShoppingItems(d, lista, "x"))).rejects.toThrow(/não encontrada/);
  });

  it("lista privada é só do dono; só dono/admin arquiva a compartilhada", async () => {
    const priv = await as(filho, casa, (d) => createShoppingList(d, { name: "Presente surpresa", visibility: "private" }));
    await as(filho, casa, (d) => addShoppingItems(d, priv, "perfume"));
    expect((await as(mae, casa, (d) => listShoppingLists(d))).map((l) => l.name)).not.toContain("Presente surpresa");
    expect(await as(mae, casa, (d) => listShoppingItems(d, priv))).toEqual([]);
    expect(await as(filho, casa, (d) => archiveShoppingList(d, lista))).toBe(false);
    expect(await as(mae, casa, (d) => archiveShoppingList(d, lista))).toBe(true);
    await expect(as(mae, casa, (d) => addShoppingItems(d, lista, "pão"))).rejects.toThrow(/não encontrada/);
  });

  it("nome de membro: visível só entre quem compartilha workspace (regressão da tela Membros)", async () => {
    const members = await db.asUser(mae.id, (q) => listMembers(q, casa));
    expect(members.map((m) => m.full_name).sort()).toEqual(["filho", "mae", "visita"]);
    const [stranger] = (await asUser(pg, estranho.id, (tx) => tx.query<{ n: string | null }>("select public.member_display_name($1) as n", [mae.id]))).rows;
    expect(stranger.n).toBeNull();
    await expect(asUser(pg, filho.id, (tx) => tx.query("select phone_e164 from profiles where id = $1", [mae.id]))).resolves.toMatchObject({ rows: [] });
  });

  it("ferramenta de IA cria a lista e reaproveita pelo nome (sem acento/caixa)", async () => {
    const tool = TOOLS.get("add_shopping_items")!;
    const c = ctx(filho, filho.personalWorkspaceId);
    const rt = (q: Parameters<Parameters<Database["asUser"]>[1]>[0]) => ({ q, ctx: c, google: null, idempotencyKey: "teste" });
    const r1 = await db.asUser(filho.id, (q) => tool.execute({ items: ["leite", "2 kg arroz"], list_name: "Açougue" }, rt(q)));
    expect(r1.summary).toMatch(/Nova lista "Açougue": 2/);
    const r2 = await db.asUser(filho.id, (q) => tool.execute({ items: ["Leite"], list_name: "acougue" }, rt(q)));
    expect(r2.summary).toMatch(/1 já estava/);
    expect(await db.asUser(filho.id, (q) => listShoppingLists({ q, ctx: c }))).toHaveLength(1);
  });

  it("validação: vazio, limite por envio e item gravado em lista de outro workspace", async () => {
    const l = await as(mae, mae.personalWorkspaceId, (d) => createShoppingList(d, { name: "Farmácia" }));
    await expect(as(mae, mae.personalWorkspaceId, (d) => addShoppingItems(d, l, " , ,"))).rejects.toThrow(/ao menos um/);
    await expect(as(mae, mae.personalWorkspaceId, (d) => addShoppingItems(d, l, Array.from({ length: 51 }, (_, i) => `item ${i}`).join(",")))).rejects.toThrow(/50/);
    await expect(asUser(pg, mae.id, (tx) => tx.query(
      "insert into shopping_items (list_id, workspace_id, added_by, name, name_key) values ($1, $2, $3, 'x', '')", [l, casa, mae.id],
    ))).rejects.toThrow();
  });
});
