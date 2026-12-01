import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { executeToolCalls } from "@/server/ai/executor";
import { createCategory, deleteCategory, renameCategory } from "@/server/services/categories";
import { createTransaction } from "@/server/services/finance";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** Lacuna F8: categorias próprias pela conversa, sem tocar nas globais e sem apagar lançamentos. */
let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bob: { id: string; personalWorkspaceId: string };
const ctx = (u: typeof ana, channel: ActorContext["channel"] = "dashboard"): ActorContext =>
  ({ userId: u.id, workspaceId: u.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-12-01T12:00:00Z"), channel });
const run = <T>(u: typeof ana, fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) =>
  db.asUser(u.id, (q) => fn({ q, ctx: ctx(u) }));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@cat.test");
  bob = await createUser(pg, "bob@cat.test");
});

describe("categorias próprias", () => {
  it("cria, não duplica por acento/caixa e o lançamento usa a nova categoria", async () => {
    const a = await run(ana, (d) => createCategory(d, { name: "Pets", kind: "expense" }));
    expect(a).toMatchObject({ created: true, category: { slug: "pets", name: "Pets" } });
    expect((await run(ana, (d) => createCategory(d, { name: "  pets ", kind: "expense" }))).created).toBe(false);
    const { transaction } = await run(ana, (d) => createTransaction(d, { kind: "expense", description: "Ração", amountCents: 9000, occurredOn: "2026-12-01", categorySlug: "pets" }));
    const [{ slug }] = (await pg.query<{ slug: string }>("select c.slug from transactions t join categories c on c.id = t.category_id where t.id = $1", [transaction.id])).rows;
    expect(slug).toBe("pets");
  });

  it("nome igual a uma categoria padrão reaproveita a padrão (não cria sombra)", async () => {
    const r = await run(ana, (d) => createCategory(d, { name: "Alimentação", kind: "expense" }));
    expect(r.created).toBe(false);
    expect((await pg.query("select 1 from categories where workspace_id = $1 and slug = 'alimentacao'", [ana.personalWorkspaceId])).rows).toHaveLength(0);
  });

  it("renomeia só a própria; padrão é protegida; conflito de nome recusado", async () => {
    expect((await run(ana, (d) => renameCategory(d, "pets", "Bichos de estimação"))).name).toBe("Bichos de estimação");
    await expect(run(ana, (d) => renameCategory(d, "Alimentação", "Comida"))).rejects.toThrow(/padrão/);
    await run(ana, (d) => createCategory(d, { name: "Academia", kind: "expense" }));
    await expect(run(ana, (d) => renameCategory(d, "Academia", "Bichos de estimação"))).rejects.toThrow(/Já existe/);
  });

  it("excluir move os lançamentos para Outros (nada é apagado)", async () => {
    const r = await run(ana, (d) => deleteCategory(d, "Bichos de estimação"));
    expect(r).toEqual({ name: "Bichos de estimação", moved: 1 });
    const [{ slug }] = (await pg.query<{ slug: string }>("select c.slug from transactions t join categories c on c.id = t.category_id where t.description = 'Ração'")).rows;
    expect(slug).toBe("outros-despesa");
  });

  it("isolamento: Bob não vê nem altera categorias da Ana", async () => {
    await run(ana, (d) => createCategory(d, { name: "Viagens Ana", kind: "expense" }));
    await expect(run(bob, (d) => renameCategory(d, "Viagens Ana", "Roubada"))).rejects.toThrow(/Não encontrei/);
    const seen = await db.asUser(bob.id, (q) => q.query("select 1 from categories where name = 'Viagens Ana'"));
    expect(seen).toHaveLength(0);
  });

  it("pelo WhatsApp: criar é direto; excluir (nível 3) exige aprovação no app", async () => {
    const [c] = await executeToolCalls({ db, ctx: ctx(ana, "whatsapp"), google: null }, [{ name: "create_category", args: { name: "Farmácia", kind: "expense" } }], "wa-cat-1");
    expect(c.status).toBe("succeeded");
    const [d] = await executeToolCalls({ db, ctx: ctx(ana, "whatsapp"), google: null }, [{ name: "delete_category", args: { name: "Farmácia" } }], "wa-cat-2");
    expect(d.status).toBe("awaiting_confirmation");
    expect((d.data as { requiresAppApproval?: boolean }).requiresAppApproval).toBe(true);
    expect((await pg.query("select 1 from categories where name = 'Farmácia'")).rows).toHaveLength(1);
  });
});
