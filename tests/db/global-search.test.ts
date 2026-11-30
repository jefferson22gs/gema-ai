import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { globalSearch, searchCommands } from "@/server/services/search";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bob: { id: string; personalWorkspaceId: string };
let casa: string;
const ctx = (u: { id: string }, ws: string): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" });
const search = (u: { id: string }, ws: string, term: string) => db.asUser(u.id, (q) => globalSearch({ q, ctx: ctx(u, ws) }, term));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@busca.test");
  bob = await createUser(pg, "bob@busca.test");
  casa = await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  await pg.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'family')", [casa, bob.id]);
  await asUser(pg, ana.id, async (tx) => {
    const ins = "insert into transactions (workspace_id, owner_id, visibility, kind, description, amount_cents, occurred_on) values ($1, $2, $3, 'expense', $4, 100, current_date)";
    await tx.query(ins, [ana.personalWorkspaceId, ana.id, "private", "Farmácia Pessoal"]);
    await tx.query(ins, [casa, ana.id, "workspace", "Farmácia da casa"]);
    await tx.query(ins, [casa, ana.id, "private", "Farmácia segredo"]);
    await tx.query(ins, [casa, ana.id, "workspace", "Desconto 100% loja_x"]);
    await tx.query("insert into tasks (workspace_id, owner_id, title, visibility) values ($1, $2, 'Comprar remédio farmácia', 'workspace')", [casa, ana.id]);
    await tx.query("insert into calendar_events (workspace_id, owner_id, title, starts_at, ends_at) values ($1, $2, 'Médico farmácia', now() + interval '1 day', now() + interval '1 day 1 hour')", [ana.personalWorkspaceId, ana.id]);
  });
});

describe("busca global (F1-08)", () => {
  it("encontra em vários tipos dentro do workspace atual", async () => {
    const hits = await search(ana, casa, "farmácia");
    expect(hits.filter((h) => h.kind === "transaction").map((h) => h.title).sort()).toEqual(["Farmácia da casa", "Farmácia segredo"]);
    expect(hits.some((h) => h.kind === "task" && h.title.includes("remédio"))).toBe(true);
    expect(hits.some((h) => h.title === "Farmácia Pessoal")).toBe(false); // outro workspace
    expect(hits.some((h) => h.kind === "event")).toBe(false); // evento é do pessoal
  });

  it("respeita privacidade e isolamento: membro não vê item privado de outro; estranho não vê nada", async () => {
    const bobHits = await search(bob, casa, "farmácia");
    expect(bobHits.filter((h) => h.kind === "transaction").map((h) => h.title)).toEqual(["Farmácia da casa"]);
    expect((await search(bob, ana.personalWorkspaceId, "farmácia")).filter((h) => h.kind !== "page")).toEqual([]);
  });

  it("% e _ são literais (sem curinga); termo curto só busca comandos", async () => {
    expect((await search(ana, casa, "100%")).filter((h) => h.kind === "transaction").map((h) => h.title)).toEqual(["Desconto 100% loja_x"]);
    expect((await search(ana, casa, "%")).every((h) => h.kind === "page")).toBe(true);
    // Com "_" curinga, "100_" casaria "100%"; como literal, não casa nada.
    expect((await search(ana, casa, "100_")).filter((h) => h.kind === "transaction")).toEqual([]);
    expect((await search(ana, casa, "a_x")).filter((h) => h.kind === "transaction")).toHaveLength(1);
  });

  it("comandos acham funcionalidades por palavra-chave sem acento", () => {
    expect(searchCommands("cartao").map((c) => c.href)).toContain("/app/financas/cartoes");
    expect(searchCommands("excluir conta").map((c) => c.href)).toEqual(["/app/configuracoes"]);
    expect(searchCommands("")).toEqual([]);
  });
});
