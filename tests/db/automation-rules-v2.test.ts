import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import {
  createFlow, deleteFlow, listFlowRuns, listFlowVersions, listFlows, runDueFlows, runFlowNow, setFlowEnabled, simulateFlow, updateFlow,
} from "@/server/automations/rules-v2";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
type U = { id: string; personalWorkspaceId: string };
let ana: U;
let bob: U;
let caio: U;
const TZ = "America/Sao_Paulo";
const ctx = (u: U, now: Date, ws = u.personalWorkspaceId): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: TZ, now, channel: "dashboard" });

/** Conta de linhas que o motor pode gravar: usada para provar que a simulação não grava nada. */
async function writeFootprint() {
  const { rows } = await pg.query<{ n: string }>(
    `select (select count(*) from automation_flow_runs) || '/' || (select count(*) from automation_artifacts) || '/' ||
            (select count(*) from notification_outbox) || '/' || (select count(*) from tasks) || '/' || (select count(*) from reminders) || '/' ||
            (select coalesce(max(last_run_at)::text, '-') from automation_flows) as n`,
  );
  return rows[0].n;
}

async function addTx(u: U, description: string, amountCents: number, createdAt: Date, occurredOn = "2026-11-19") {
  await pg.query(
    `insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on, status, created_at)
     values ($1, $2, 'expense', $3, $4, $5, 'paid', $6)`,
    [u.personalWorkspaceId, u.id, description, amountCents, occurredOn, createdAt],
  );
}

const bigSpend = {
  name: "Gasto alto",
  trigger: { type: "transaction.created" },
  conditions: { op: "and", items: [{ field: "amountCents", cmp: "gte", value: 50000 }] },
  actions: [
    { type: "notify", channels: ["dashboard"], title: "Gasto de {{amountCents}}", body: "{{description}}" },
    { type: "create_task", title: "Revisar {{description}}", priority: "high" },
  ],
  limits: { maxPerHour: 2, maxPerDay: 3 },
};

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@flow.test");
  bob = await createUser(pg, "bob@flow.test");
  caio = await createUser(pg, "caio@flow.test");
});

describe("regras genéricas (AUT-02)", () => {
  const t0 = new Date("2026-11-19T12:00:00Z");
  let flowId: string;

  it("cria regra validada (versão 1) e rejeita definição proibida", async () => {
    ({ id: flowId } = await db.asUser(ana.id, (q) => createFlow({ q, ctx: ctx(ana, t0) }, bigSpend)));
    const [f] = await db.asUser(ana.id, (q) => listFlows({ q, ctx: ctx(ana, t0) }));
    expect(f).toMatchObject({ name: "Gasto alto", current_version: 1, trigger_type: "transaction.created", enabled: true });
    expect(f.next_run_at?.toISOString()).toBe("2026-11-19T12:15:00.000Z");
    await expect(db.asUser(ana.id, (q) => createFlow({ q, ctx: ctx(ana, t0) }, { ...bigSpend, actions: [{ type: "transfer", amountCents: 1 }] }))).rejects.toThrow(/Ação não permitida/);
  });

  it("simulação mostra o que faria e não grava nada", async () => {
    await addTx(ana, "TV nova", 250000, new Date("2026-11-19T12:05:00Z"));
    await addTx(ana, "Café", 900, new Date("2026-11-19T12:06:00Z"));
    const before = await writeFootprint();
    const now = new Date("2026-11-19T12:20:00Z");
    const sim = await db.asUser(ana.id, (q) => simulateFlow({ q, ctx: ctx(ana, now) }, { flowId }));
    expect(sim.items.map((i) => i.status).sort()).toEqual(["condition_false", "would_run"]);
    const run = sim.items.find((i) => i.status === "would_run")!;
    expect(run.actions.map((a) => a.type)).toEqual(["notify", "create_task"]);
    expect(run.actions[0].title.replace(/\s/g, " ")).toBe("Gasto de R$ 2.500,00");
    // Definição não salva também simula, sem gravar.
    const draft = await db.asUser(ana.id, (q) => simulateFlow({ q, ctx: ctx(ana, now) }, { definition: { ...bigSpend, conditions: undefined } }));
    expect(draft.items.filter((i) => i.status === "would_run")).toHaveLength(2);
    expect(await writeFootprint()).toBe(before);
  });

  it("execução real grava ações, registra a versão e é idempotente por (regra, evento)", async () => {
    const now = new Date("2026-11-19T12:20:00Z");
    expect(await runDueFlows(db, now)).toMatchObject({ flows: 1, ran: 1, skipped: 1, failed: 0 });
    const runs = await db.asUser(ana.id, (q) => listFlowRuns({ q, ctx: ctx(ana, now) }, flowId));
    expect(runs.filter((r) => r.status === "succeeded")).toHaveLength(1);
    expect(runs[0]).toMatchObject({ version: 1, depth: 0 });
    expect(runs[0].event_key).toMatch(/^tx:/);
    const outbox = (await pg.query<{ kind: string; user_id: string }>("select kind, user_id from notification_outbox where kind = 'automation'")).rows;
    expect(outbox).toEqual([{ kind: "automation", user_id: ana.id }]);
    const tasks = (await pg.query<{ title: string; source: string }>("select title, source from tasks where owner_id = $1", [ana.id])).rows;
    expect(tasks).toEqual([{ title: "Revisar TV nova", source: "automation" }]);
    // Forçar a varredura de novo no mesmo instante: o evento já processado não repete.
    await pg.query("update automation_flows set next_run_at = $2 where id = $1", [flowId, now]);
    expect(await runDueFlows(db, now)).toMatchObject({ ran: 0 });
    expect((await pg.query("select 1 from tasks where owner_id = $1", [ana.id])).rows).toHaveLength(1);
  });

  it("limite anti-loop por hora e por dia", async () => {
    const base = new Date("2026-11-19T13:00:00Z");
    for (let i = 0; i < 4; i++) await addTx(ana, `Compra grande ${i}`, 60000 + i, new Date(base.getTime() + i * 60_000));
    const now = new Date("2026-11-19T13:10:00Z");
    const sim = await db.asUser(ana.id, (q) => simulateFlow({ q, ctx: ctx(ana, now) }, { flowId }));
    // 1 já executada na última hora (12:20) + limite 2/h ⇒ só 1 nova; as demais ficam limitadas.
    expect(sim.items.filter((i) => i.status === "would_run")).toHaveLength(1);
    expect(sim.items.filter((i) => i.status === "rate_limited")).toHaveLength(3);
    await pg.query("update automation_flows set next_run_at = $2 where id = $1", [flowId, now]);
    expect(await runDueFlows(db, now)).toMatchObject({ ran: 1, rateLimited: 3 });
    // Duas horas depois: a janela por hora liberou, mas o limite diário (3) segura em mais 1.
    const later = new Date("2026-11-19T15:30:00Z");
    await pg.query("update automation_flows set next_run_at = $2 where id = $1", [flowId, later]);
    expect(await runDueFlows(db, later)).toMatchObject({ ran: 1, rateLimited: 2 });
    const ok = (await pg.query("select 1 from automation_flow_runs where flow_id = $1 and status = 'succeeded'", [flowId])).rows;
    expect(ok).toHaveLength(3);
  });

  it("ação gerada por automação não dispara a mesma regra; profundidade máxima entre regras", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    // Regra B: tarefa vencida ⇒ cria tarefa. As tarefas criadas por B, quando vencerem, não disparam B.
    const overdue = {
      name: "Tarefa vencida", trigger: { type: "task.overdue" },
      actions: [{ type: "create_task", title: "Follow-up: {{title}}", dueInDays: 0 }],
      limits: { maxPerHour: 50, maxPerDay: 100 },
    };
    const { id: b } = await db.asUser(bob.id, (q) => createFlow({ q, ctx: ctx(bob, now) }, overdue));
    await asUser(pg, bob.id, (tx) => tx.query("insert into tasks (workspace_id, owner_id, title, due_at) values ($1, $2, 'Pagar IPVA', $3)", [bob.personalWorkspaceId, bob.id, new Date("2026-11-19T12:00:00Z")]));
    expect(await runFlowNow(db, bob.id, bob.personalWorkspaceId, b, now)).toMatchObject({ ran: 1 });
    const [child] = (await pg.query<{ id: string; title: string; due_at: Date }>("select id, title, due_at from tasks where title like 'Follow-up%'")).rows;
    expect(child.title).toBe("Follow-up: Pagar IPVA");
    const later = new Date("2026-11-21T12:00:00Z"); // a tarefa criada (prazo 20/11) venceu
    const sim = await db.asUser(bob.id, (q) => simulateFlow({ q, ctx: ctx(bob, later) }, { flowId: b }));
    expect(sim.items.find((i) => i.eventKey.startsWith(`task:${child.id}`))?.status).toBe("self_loop");
    expect(sim.items.find((i) => !i.eventKey.startsWith(`task:${child.id}`))?.status).toBe("already_ran");

    // Profundidade: artefato de outra regra já no nível máximo ⇒ não dispara.
    const { id: c } = await db.asUser(bob.id, (q) => createFlow({ q, ctx: ctx(bob, later) }, { ...overdue, name: "Outra" }));
    await pg.query("update automation_artifacts set depth = 3 where resource_id = $1", [child.id]);
    const sim2 = await db.asUser(bob.id, (q) => simulateFlow({ q, ctx: ctx(bob, later) }, { flowId: c }));
    expect(sim2.items.find((i) => i.eventKey.startsWith(`task:${child.id}`))?.status).toBe("max_depth");
    await pg.query("update automation_artifacts set depth = 1 where resource_id = $1", [child.id]);
    const sim3 = await db.asUser(bob.id, (q) => simulateFlow({ q, ctx: ctx(bob, later) }, { flowId: c }));
    const chained = sim3.items.find((i) => i.eventKey.startsWith(`task:${child.id}`))!;
    expect(chained).toMatchObject({ status: "would_run", depth: 1 });
  });

  it("versionamento: edição cria nova versão, execução registra a versão usada", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const edited = { ...bigSpend, name: "Gasto muito alto", conditions: { op: "and", items: [{ field: "amountCents", cmp: "gte", value: 100000 }] } };
    expect(await db.asUser(ana.id, (q) => updateFlow({ q, ctx: ctx(ana, now) }, flowId, edited))).toEqual({ version: 2 });
    const versions = await db.asUser(ana.id, (q) => listFlowVersions({ q, ctx: ctx(ana, now) }, flowId));
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[1].definition.name).toBe("Gasto alto");
    await addTx(ana, "Notebook", 500000, new Date("2026-11-20T12:01:00Z"), "2026-11-20");
    const at = new Date("2026-11-20T12:30:00Z");
    await pg.query("update automation_flows set next_run_at = $2 where id = $1", [flowId, at]);
    await runDueFlows(db, at);
    const [last] = await db.asUser(ana.id, (q) => listFlowRuns({ q, ctx: ctx(ana, at) }, flowId, 1));
    expect(last).toMatchObject({ version: 2, status: "succeeded" });
    // Versões são imutáveis para o cliente.
    await expect(asUser(pg, ana.id, (tx) => tx.query("update automation_flow_versions set definition = '{}' where flow_id = $1", [flowId]))).rejects.toThrow();
    await expect(asUser(pg, ana.id, (tx) => tx.query("update automation_flows set current_version = 9 where id = $1", [flowId]))).rejects.toThrow(/versão/);
  });

  it("isolamento: outro usuário/workspace não lê, não edita, não executa nem simula", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    expect(await db.asUser(caio.id, (q) => listFlows({ q, ctx: ctx(caio, now, ana.personalWorkspaceId) }))).toEqual([]);
    await expect(db.asUser(caio.id, (q) => updateFlow({ q, ctx: ctx(caio, now, ana.personalWorkspaceId) }, flowId, bigSpend))).rejects.toThrow(/não encontrada/);
    await expect(db.asUser(caio.id, (q) => simulateFlow({ q, ctx: ctx(caio, now, ana.personalWorkspaceId) }, { flowId }))).rejects.toThrow(/não encontrada/);
    await expect(runFlowNow(db, caio.id, ana.personalWorkspaceId, flowId, now)).rejects.toThrow(/não encontrada/);
    await expect(db.asUser(caio.id, (q) => setFlowEnabled({ q, ctx: ctx(caio, now) }, flowId, false))).rejects.toThrow(/não encontrada/);
    await expect(db.asUser(caio.id, (q) => deleteFlow({ q, ctx: ctx(caio, now) }, flowId))).rejects.toThrow(/não encontrada/);
    for (const t of ["automation_flows", "automation_flow_versions", "automation_flow_runs", "automation_artifacts"]) {
      const { rows } = await asUser(pg, caio.id, (tx) => tx.query(`select * from ${t}`));
      expect(rows, t).toEqual([]);
    }
    // Inserir regra em workspace alheio é barrado pela RLS.
    await expect(asUser(pg, caio.id, (tx) => tx.query(
      "insert into automation_flows (workspace_id, owner_id, name, trigger_type) values ($1, $2, 'x', 'goal.reached')", [ana.personalWorkspaceId, caio.id],
    ))).rejects.toThrow();
    // Cliente não grava execuções diretamente.
    await expect(asUser(pg, ana.id, (tx) => tx.query(
      "insert into automation_flow_runs (flow_id, workspace_id, owner_id, version, event_key) values ($1, $2, $3, 1, 'fake')", [flowId, ana.personalWorkspaceId, ana.id],
    ))).rejects.toThrow();
    // Simulação da própria regra de Caio não enxerga transações de Ana.
    const sim = await db.asUser(caio.id, (q) => simulateFlow({ q, ctx: ctx(caio, now) }, { definition: bigSpend }));
    expect(sim.items).toEqual([]);
  });

  it("pausar e remover", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    await db.asUser(ana.id, (q) => setFlowEnabled({ q, ctx: ctx(ana, now) }, flowId, false));
    expect((await db.asUser(ana.id, (q) => listFlows({ q, ctx: ctx(ana, now) })))[0]).toMatchObject({ enabled: false, next_run_at: null });
    await expect(runFlowNow(db, ana.id, ana.personalWorkspaceId, flowId, now)).rejects.toThrow(/Ative/);
    await db.asUser(ana.id, (q) => deleteFlow({ q, ctx: ctx(ana, now) }, flowId));
    expect(await db.asUser(ana.id, (q) => listFlows({ q, ctx: ctx(ana, now) }))).toEqual([]);
  });
});
