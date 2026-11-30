import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { archiveHabit, createHabit, listHabits, setHabitDone } from "@/server/services/habits";
import { TOOLS } from "@/server/ai/tools";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bob: { id: string; personalWorkspaceId: string };
const NOW = new Date();
const ctx = (u: typeof ana, ws = u.personalWorkspaceId): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: NOW, channel: "dashboard" });
const day = (offset: number) => { const d = new Date(NOW.getTime() + offset * 86_400_000); return d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); };

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@habito.test");
  bob = await createUser(pg, "bob@habito.test");
});

describe("hábitos (TSK-02)", () => {
  let agua: string;

  it("cria, registra dias (idempotente) e calcula sequência", async () => {
    agua = await db.asUser(ana.id, (q) => createHabit({ q, ctx: ctx(ana) }, { name: "Beber água" }));
    for (const o of [-3, -2, -1, 0, 0]) await db.asUser(ana.id, (q) => setHabitDone({ q, ctx: ctx(ana) }, agua, true, day(o)));
    const [h] = await db.asUser(ana.id, (q) => listHabits({ q, ctx: ctx(ana) }));
    expect(h.stats).toMatchObject({ current: 4, best: 4, doneToday: true });
    expect(h.recent.at(-1)).toEqual({ date: day(0), done: true });
    await db.asUser(ana.id, (q) => setHabitDone({ q, ctx: ctx(ana) }, agua, false));
    expect((await db.asUser(ana.id, (q) => listHabits({ q, ctx: ctx(ana) })))[0].stats).toMatchObject({ current: 3, doneToday: false });
  });

  it("ferramenta de IA registra hoje pelo nome aproximado (sem acento) e informa a sequência", async () => {
    const tool = TOOLS.get("log_habit")!;
    const r = await db.asUser(ana.id, (q) => tool.execute({ name: "agua" }, { q, ctx: ctx(ana), google: null, idempotencyKey: "t" }));
    expect(r.summary).toMatch(/Sequência: 4/);
    await expect(db.asUser(ana.id, (q) => tool.execute({ name: "meditar" }, { q, ctx: ctx(ana), google: null, idempotencyKey: "t" }))).rejects.toThrow(/Não encontrei/);
  });

  it("validações: dia futuro, muito antigo, meta semanal fora de 1–7", async () => {
    await expect(db.asUser(ana.id, (q) => setHabitDone({ q, ctx: ctx(ana) }, agua, true, day(2)))).rejects.toThrow(/futuro/);
    await expect(db.asUser(ana.id, (q) => setHabitDone({ q, ctx: ctx(ana) }, agua, true, day(-90)))).rejects.toThrow(/60 dias/);
    await expect(db.asUser(ana.id, (q) => createHabit({ q, ctx: ctx(ana) }, { name: "Academia", frequency: "weekly", targetPerPeriod: 8 }))).rejects.toThrow(/1 a 7/);
    await expect(db.asUser(ana.id, (q) => createHabit({ q, ctx: ctx(ana) }, { name: " " }))).rejects.toThrow(/obrigatório/);
  });

  it("privado: outro usuário não vê nem registra; arquivar some da lista", async () => {
    expect(await db.asUser(bob.id, (q) => listHabits({ q, ctx: ctx(bob, ana.personalWorkspaceId) }))).toEqual([]);
    await expect(db.asUser(bob.id, (q) => setHabitDone({ q, ctx: ctx(bob, ana.personalWorkspaceId) }, agua, true))).rejects.toThrow(/Só quem criou/);
    await expect(asUser(pg, bob.id, (tx) => tx.query("select * from habit_logs where habit_id = $1", [agua]))).resolves.toMatchObject({ rows: [] });
    expect(await db.asUser(bob.id, (q) => archiveHabit({ q, ctx: ctx(bob) }, agua))).toBe(false);
    expect(await db.asUser(ana.id, (q) => archiveHabit({ q, ctx: ctx(ana) }, agua))).toBe(true);
    expect(await db.asUser(ana.id, (q) => listHabits({ q, ctx: ctx(ana) }))).toEqual([]);
    await expect(db.asUser(ana.id, (q) => setHabitDone({ q, ctx: ctx(ana) }, agua, true))).rejects.toThrow(/Só quem criou/);
  });
});
