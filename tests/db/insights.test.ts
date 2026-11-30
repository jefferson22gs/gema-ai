import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { createFlow, runDueFlows, simulateFlow } from "@/server/automations/rules-v2";
import { convertInsightToTask, dismissInsight, generateInsights, listInsights } from "@/server/services/insights";
import { automationJobHandlers } from "@/server/jobs/automation-handlers";
import { runJobs } from "@/server/jobs/queue";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
type U = { id: string; personalWorkspaceId: string };
let ana: U;
let bob: U;
const TZ = "America/Sao_Paulo";
const NOW = new Date("2026-11-20T15:00:00Z");
const ctx = (u: U, now = NOW, ws = u.personalWorkspaceId): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: TZ, now, channel: "dashboard" });

async function tx(u: U, values: { kind?: string; amount: number; on: string; category?: string | null; status?: string; card?: string; bill?: string; dueOn?: string }) {
  await pg.query(
    `insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on, status, category_id, card_id, card_bill_id, due_on)
     values ($1, $2, $3, 'lançamento', $4, $5, $6, $7, $8, $9, $10)`,
    [u.personalWorkspaceId, u.id, values.kind ?? "expense", values.amount, values.on, values.status ?? "paid", values.category ?? null, values.card ?? null, values.bill ?? null, values.dueOn ?? null],
  );
}

/** Cenário controlado de Ana: cada gatilho do AUT-03 tem exatamente um caso positivo. */
async function seedAna() {
  const ws = ana.personalWorkspaceId;
  const [mercado] = (await pg.query<{ id: string }>("select id from categories where workspace_id is null and kind = 'expense' order by slug limit 1")).rows;
  await pg.query("insert into financial_accounts (workspace_id, owner_id, name, opening_balance_cents) values ($1, $2, 'Conta', 300000)", [ws, ana.id]);
  // Média 3 meses (ago–out) = 100.000; novembro até hoje = 150.000 ⇒ +50%.
  for (const on of ["2026-08-10", "2026-09-10", "2026-10-10"]) await tx(ana, { amount: 100000, on, category: mercado.id });
  await tx(ana, { amount: 150000, on: "2026-11-05", category: mercado.id });
  // Saldo realizado = 300.000 − 450.000 = −150.000 (abaixo de qualquer limite positivo).
  // Cartão: limite 100.000, fatura aberta 85.000 ⇒ 85%.
  const [card] = (await pg.query<{ id: string }>(
    "insert into credit_cards (workspace_id, owner_id, name, limit_cents, closing_day, due_day) values ($1, $2, 'Nubank', 100000, 5, 15) returning id", [ws, ana.id],
  )).rows;
  const [bill] = (await pg.query<{ id: string }>(
    "insert into credit_card_bills (card_id, workspace_id, owner_id, reference, closing_date, due_date) values ($1, $2, $3, '2026-12', '2026-12-05', '2026-12-15') returning id",
    [card.id, ws, ana.id],
  )).rows;
  await tx(ana, { amount: 85000, on: "2026-11-15", status: "paid", card: card.id, bill: bill.id });
  // Documento vence em 10 dias; meta atingida.
  await pg.query(
    "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, expires_on) values ($1, $2, $3, 'CNH.pdf', 'application/pdf', 100, '2026-11-30')",
    [ws, ana.id, `${ws}/${ana.id}/cnh.pdf`],
  );
  const [goal] = (await pg.query<{ id: string }>("insert into goals (workspace_id, owner_id, name, target_cents) values ($1, $2, 'Reserva', 100000) returning id", [ws, ana.id])).rows;
  await pg.query("insert into goal_contributions (goal_id, workspace_id, owner_id, amount_cents, contributed_on) values ($1, $2, $3, 100000, '2026-11-10')", [goal.id, ws, ana.id]);
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@insight.test");
  bob = await createUser(pg, "bob@insight.test");
  await seedAna();
});

describe("gatilhos do AUT-03 com dados controlados", () => {
  const defs = {
    "balance.below": { type: "balance.below", thresholdCents: 50000 },
    "spending.above_average": { type: "spending.above_average", thresholdPct: 30 },
    "card.limit_usage": { type: "card.limit_usage", thresholdPct: 80 },
    "document.expiring": { type: "document.expiring", daysBefore: 15 },
    "goal.reached": { type: "goal.reached" },
  } as const;

  for (const [name, trigger] of Object.entries(defs)) {
    it(`${name} dispara uma vez com o cálculo registrado`, async () => {
      const def = { name, trigger, actions: [{ type: "notify", channels: ["dashboard"], title: `Alerta ${name}`, body: "ok" }] };
      const sim = await db.asUser(ana.id, (q) => simulateFlow({ q, ctx: ctx(ana) }, { definition: def }));
      expect(sim.items).toHaveLength(1);
      expect(sim.items[0].status).toBe("would_run");
      expect(sim.items[0].calculation?.rule).toBe(name);
      // Mesmo gatilho não dispara para Bob (sem dados).
      expect((await db.asUser(bob.id, (q) => simulateFlow({ q, ctx: ctx(bob) }, { definition: def }))).items).toEqual([]);
    });
  }

  it("valores calculados batem com a regra documentada", async () => {
    const run = async (trigger: unknown) => (await db.asUser(ana.id, (q) => simulateFlow({ q, ctx: ctx(ana) }, { definition: { name: "x", trigger, actions: [{ type: "notify", channels: ["dashboard"], title: "t", body: "b" }] } }))).items[0];
    expect((await run(defs["balance.below"])).fields).toEqual({ balanceCents: -150000, thresholdCents: 50000, gapCents: 200000 });
    expect((await run(defs["spending.above_average"])).fields).toMatchObject({ currentCents: 150000, averageCents: 100000, increasePct: 50, monthsWithData: 3 });
    expect((await run(defs["card.limit_usage"])).fields).toEqual({ card: "Nubank", limitCents: 100000, usedCents: 85000, usagePct: 85 });
    expect((await run(defs["document.expiring"])).fields).toEqual({ fileName: "CNH.pdf", docKind: "other", daysLeft: 10, expiresOn: "2026-11-30" });
    expect((await run(defs["goal.reached"])).fields).toEqual({ goal: "Reserva", targetCents: 100000, savedCents: 100000 });
    // Abaixo do limiar não dispara.
    expect(await run({ type: "card.limit_usage", thresholdPct: 90 })).toBeUndefined();
    expect(await run({ type: "spending.above_average", thresholdPct: 60 })).toBeUndefined();
    expect(await run({ type: "document.expiring", daysBefore: 5 })).toBeUndefined();
  });

  it("execução real de gatilho de saldo gera uma notificação por dia (idempotente)", async () => {
    const def = { name: "Saldo", trigger: defs["balance.below"], actions: [{ type: "notify", channels: ["dashboard"], title: "Saldo em {{balanceCents}}", body: "Limite {{thresholdCents}}" }] };
    const { id } = await db.asUser(ana.id, (q) => createFlow({ q, ctx: ctx(ana) }, def));
    const at = new Date(NOW.getTime() + 20 * 60_000);
    expect(await runDueFlows(db, at)).toMatchObject({ ran: 1 });
    await pg.query("update automation_flows set next_run_at = $2 where id = $1", [id, at]);
    expect(await runDueFlows(db, at)).toMatchObject({ ran: 0 });
    const rows = (await pg.query<{ data: { calculation: { rule: string } } }>("select data from notification_outbox where kind = 'automation' and user_id = $1", [ana.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].data.calculation.rule).toBe("balance.below");
  });
});

describe("feed de insights (INS-01)", () => {
  it("gera insights com origem rastreável e não duplica (dedupe por tipo + período)", async () => {
    expect(await db.asUser(ana.id, (q) => generateInsights({ q, ctx: ctx(ana) }))).toEqual({ created: 5, existing: 0 });
    expect(await db.asUser(ana.id, (q) => generateInsights({ q, ctx: ctx(ana) }))).toEqual({ created: 0, existing: 5 });
    const list = await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }));
    expect(list.map((i) => i.kind).sort()).toEqual(["card_limit_usage", "document_expiring", "goal_reached", "low_balance", "spending_above_average"]);
    const spend = list.find((i) => i.kind === "spending_above_average")!;
    expect(spend.source).toMatchObject({ rule: "spending.above_average", origin: "insights.spendingAboveAverage", result: { currentCents: 150000, averageCents: 100000 } });
    expect(spend.confidence).toBe(0.9);
    expect(spend.period_key).toMatch(/^2026-11:/);
  });

  it("dispensar tira do feed e não volta ao gerar de novo", async () => {
    const [goal] = (await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }))).filter((i) => i.kind === "goal_reached");
    await db.asUser(ana.id, (q) => dismissInsight({ q, ctx: ctx(ana) }, goal.id));
    await db.asUser(ana.id, (q) => generateInsights({ q, ctx: ctx(ana) }));
    const list = await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }));
    expect(list.find((i) => i.kind === "goal_reached")).toBeUndefined();
    await expect(db.asUser(ana.id, (q) => dismissInsight({ q, ctx: ctx(ana) }, goal.id))).rejects.toThrow(/já tratado/);
  });

  it("criar tarefa a partir do insight marca convertido (idempotente)", async () => {
    const [card] = (await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }))).filter((i) => i.kind === "card_limit_usage");
    const { taskId } = await db.asUser(ana.id, (q) => convertInsightToTask({ q, ctx: ctx(ana) }, card.id));
    expect((await db.asUser(ana.id, (q) => convertInsightToTask({ q, ctx: ctx(ana) }, card.id))).taskId).toBe(taskId);
    const [task] = (await pg.query<{ title: string; notes: string; owner_id: string }>("select title, notes, owner_id from tasks where id = $1", [taskId])).rows;
    expect(task.owner_id).toBe(ana.id);
    expect(task.title).toMatch(/Nubank/);
    expect(task.notes).toMatch(/card\.limit_usage/);
    const all = await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }, "all"));
    expect(all.find((i) => i.id === card.id)).toMatchObject({ status: "converted", task_id: taskId });
  });

  it("isolamento: outro usuário/workspace não lê, não altera e não converte", async () => {
    const [mine] = await db.asUser(ana.id, (q) => listInsights({ q, ctx: ctx(ana) }));
    expect(await db.asUser(bob.id, (q) => listInsights({ q, ctx: ctx(bob, NOW, ana.personalWorkspaceId) }, "all"))).toEqual([]);
    await expect(db.asUser(bob.id, (q) => dismissInsight({ q, ctx: ctx(bob, NOW, ana.personalWorkspaceId) }, mine.id))).rejects.toThrow(/não encontrado/);
    await expect(db.asUser(bob.id, (q) => convertInsightToTask({ q, ctx: ctx(bob) }, mine.id))).rejects.toThrow(/não encontrado/);
    const { rows } = await asUser(pg, bob.id, (t) => t.query("select * from insights"));
    expect(rows).toEqual([]);
    const upd = await asUser(pg, bob.id, (t) => t.query("update insights set status = 'dismissed' where id = $1 returning id", [mine.id]));
    expect(upd.rows).toEqual([]);
    await expect(asUser(pg, bob.id, (t) => t.query(
      "insert into insights (workspace_id, user_id, kind, period_key, title, explanation, source, confidence) values ($1, $2, 'goal_reached', 'x', 't', 'e', '{}', 1)",
      [ana.personalWorkspaceId, bob.id],
    ))).rejects.toThrow();
    // Bob gerando no próprio workspace não usa dados de Ana.
    expect(await db.asUser(bob.id, (q) => generateInsights({ q, ctx: ctx(bob) }))).toEqual({ created: 0, existing: 0 });
    // Nem a própria Ana pode reescrever conteúdo/origem (só o estado).
    await expect(asUser(pg, ana.id, (t) => t.query("update insights set title = 'forjado' where id = $1", [mine.id]))).rejects.toThrow();
    await expect(asUser(pg, ana.id, (t) => t.query("delete from insights where id = $1", [mine.id]))).rejects.toThrow();
  });

  it("jobs: agenda diária enfileira um job por titular e o job gera sob RLS", async () => {
    await pg.query("delete from insights");
    const handlers = automationJobHandlers(db);
    await db.asService((q) => q.query("insert into system_jobs (kind, payload, dedupe_key) values ('insights.schedule', '{}', 'ins:schedule:test')"));
    const far = new Date(Date.now() + 60_000);
    const r1 = await runJobs(db, handlers, far);
    expect(r1).toMatchObject({ succeeded: 1, dead: 0, retried: 0 });
    const jobs = (await pg.query<{ payload: { userId: string } }>("select payload from system_jobs where kind = 'insights.generate'")).rows;
    expect(jobs.map((j) => j.payload.userId)).toEqual([ana.id]);
    expect(await runJobs(db, handlers, far)).toMatchObject({ succeeded: 1 });
    expect((await pg.query("select 1 from insights where user_id = $1", [ana.id])).rows.length).toBeGreaterThan(0);
  });
});
