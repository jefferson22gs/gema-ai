import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { handleUserMessage } from "@/server/ai/orchestrator";
import { addMemory, clearMemories, deleteMemory, exportMemories, listMemories, looksSensitive, recallMemories, updateMemory } from "@/server/services/memories";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bob: { id: string; personalWorkspaceId: string };
let casa: string;
const ctx = (u: { id: string }, ws: string): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" });
const as = <T>(u: { id: string }, ws: string, fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) => db.asUser(u.id, (q) => fn({ q, ctx: ctx(u, ws) }));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@memoria.test");
  bob = await createUser(pg, "bob@memoria.test");
  casa = await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  await pg.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [casa, bob.id]);
});

describe("memória do assistente (AI-06)", () => {
  it("cria, não duplica, edita, fixa, exporta e exclui", async () => {
    const a = await as(ana, ana.personalWorkspaceId, (d) => addMemory(d, { category: "preference", content: "Prefiro reuniões depois das 14h" }));
    expect((await as(ana, ana.personalWorkspaceId, (d) => addMemory(d, { category: "routine", content: "  prefiro reuniões depois das 14h " }))).created).toBe(false);
    await as(ana, ana.personalWorkspaceId, (d) => updateMemory(d, a.id, { pinned: true, content: "Prefiro reuniões depois das 15h" }));
    const [m] = await as(ana, ana.personalWorkspaceId, (d) => listMemories(d));
    expect(m).toMatchObject({ content: "Prefiro reuniões depois das 15h", category: "routine", pinned: true });
    expect(await as(ana, ana.personalWorkspaceId, (d) => exportMemories(d))).toEqual([expect.objectContaining({ memoria: "Prefiro reuniões depois das 15h", categoria: "Rotina" })]);
    expect(await as(ana, ana.personalWorkspaceId, (d) => deleteMemory(d, a.id))).toBe(true);
  });

  it("recusa dados sensíveis (senha, cartão, CPF)", async () => {
    expect(looksSensitive("minha senha do banco é 1234")).toBe(true);
    expect(looksSensitive("cartão 4111 1111 1111 1111")).toBe(true);
    expect(looksSensitive("CPF 123.456.789-09")).toBe(true);
    expect(looksSensitive("gosto de café sem açúcar")).toBe(false);
    await expect(as(ana, ana.personalWorkspaceId, (d) => addMemory(d, { category: "other", content: "minha senha é abc123" }))).rejects.toThrow(/não guarda senhas/);
  });

  it("sem contaminação: outro membro (mesmo admin) e outro workspace não leem nem alteram", async () => {
    const mine = await as(ana, casa, (d) => addMemory(d, { category: "person", content: "Minha filha se chama Laura" }));
    expect(await as(bob, casa, (d) => listMemories(d))).toEqual([]);
    expect(await as(ana, ana.personalWorkspaceId, (d) => listMemories(d))).toEqual([]);
    expect(await as(bob, casa, (d) => deleteMemory(d, mine.id))).toBe(false);
    await expect(as(bob, casa, (d) => updateMemory(d, mine.id, { content: "alterado" }))).rejects.toThrow(/não encontrada/);
    await expect(asUser(pg, bob.id, (tx) => tx.query("insert into ai_memories (workspace_id, owner_id, category, content) values ($1, $2, 'other', 'forjada')", [casa, ana.id]))).rejects.toThrow();
  });

  it("recuperação prioriza fixadas e relevância, e marca uso", async () => {
    await as(ana, casa, (d) => addMemory(d, { category: "routine", content: "Vou à academia às terças e quintas" }));
    const fixed = await as(ana, casa, (d) => addMemory(d, { category: "preference", content: "Respostas curtas, por favor" }));
    await as(ana, casa, (d) => updateMemory(d, fixed.id, { pinned: true }));
    const got = await as(ana, casa, (d) => recallMemories(d, "qual dia eu vou na academia?", 2));
    expect(got.map((g) => g.content)).toEqual(["Respostas curtas, por favor", "Vou à academia às terças e quintas"]);
    expect(got.every((g) => g.last_used_at === null)).toBe(true); // valor anterior ao uso
    const after = await as(ana, casa, (d) => listMemories(d));
    expect(after.filter((m) => m.last_used_at !== null)).toHaveLength(2);
  });

  it("entra no contexto do assistente só com memória ativada; esquecer tudo limpa", async () => {
    const cfg = ctx(ana, casa);
    const model = new ScriptedModel(() => ({ text: "ok" }));
    await handleUserMessage({ db, ctx: cfg, model, google: null }, { provider: "dashboard", providerMessageId: "mem-1", text: "quando é a academia?" });
    expect(model.calls[0].systemInstruction).not.toContain("academia às terças");
    await pg.query("update user_preferences set memory_enabled = true where user_id = $1", [ana.id]);
    await handleUserMessage({ db, ctx: cfg, model, google: null }, { provider: "dashboard", providerMessageId: "mem-2", text: "quando é a academia?" });
    expect(model.calls[1].systemInstruction).toContain("academia às terças");
    expect(await as(ana, casa, (d) => clearMemories(d))).toBeGreaterThan(0);
    expect(await as(ana, casa, (d) => listMemories(d))).toEqual([]);
  });
});
