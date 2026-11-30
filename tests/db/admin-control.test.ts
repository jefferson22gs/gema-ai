import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import {
  activateAgentVersion, activeAgentInstructions, agentPromptHistory, isEnabled, publishAgentInstructions, resetControlCache, setFlag, systemHealth,
} from "@/server/admin/control";
import { handleUserMessage } from "@/server/ai/orchestrator";
import { listPlans } from "@/server/ai/plans";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

let pg: PGlite;
let db: Database;
let admin: { id: string; personalWorkspaceId: string };

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  admin = await createUser(pg, "admin@gema.test");
});
beforeEach(() => resetControlCache());

describe("feature flags com efeito real (ADM-01)", () => {
  it("desligar ai.plans faz pedido composto rodar sem plano; mudança auditada", async () => {
    await setFlag(db, admin.id, "ai.plans", false);
    expect(await isEnabled(db, "ai.plans")).toBe(false);
    const ctx = { userId: admin.id, workspaceId: admin.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" as const };
    const model = new ScriptedModel(() => ({ functionCalls: [{ name: "create_task", args: { title: "A" } }, { name: "create_task", args: { title: "B" } }] }));
    await handleUserMessage({ db, ctx, model, google: null }, { provider: "dashboard", providerMessageId: "f-1", text: "cria A e B" });
    expect(await listPlans(db, ctx)).toEqual([]);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from tasks where title in ('A', 'B')")).rows;
    expect(n).toBe(2);
    await setFlag(db, admin.id, "ai.plans", true);
    const [a] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where action = 'admin.flag.changed'")).rows;
    expect(a.n).toBe(2);
    await expect(setFlag(db, admin.id, "nao.existe", true)).rejects.toThrow(/inexistente/);
    expect(await isEnabled(db, "nao.existe", false)).toBe(false);
  });
});

describe("orientação de agentes versionada", () => {
  it("publica versões, ativa uma por vez, faz rollback e entra no prompt do agente", async () => {
    expect(await publishAgentInstructions(db, admin.id, "finance", "Sempre cite a data do saldo.")).toBe(1);
    expect(await publishAgentInstructions(db, admin.id, "finance", "Sempre cite a data do saldo e a origem.")).toBe(2);
    expect((await activeAgentInstructions(db, "finance"))?.version).toBe(2);
    await activateAgentVersion(db, admin.id, "finance", 1);
    expect(await activeAgentInstructions(db, "finance")).toEqual({ version: 1, instructions: "Sempre cite a data do saldo." });
    expect((await agentPromptHistory(db)).filter((h) => h.active)).toHaveLength(1);
    await expect(publishAgentInstructions(db, admin.id, "finance", "  ")).rejects.toThrow();

    const ctx = { userId: admin.id, workspaceId: admin.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" as const };
    const model = new ScriptedModel(() => ({ text: "ok" }));
    await handleUserMessage({ db, ctx, model, google: null }, { provider: "dashboard", providerMessageId: "p-1", text: "quanto gastei?", agent: "finance" });
    expect(model.calls[0].systemInstruction).toContain("Sempre cite a data do saldo.");
    expect(model.calls[0].systemInstruction).not.toContain("e a origem");
  });

  it("tabelas de controle inacessíveis ao cliente", async () => {
    await expect(asUser(pg, admin.id, (tx) => tx.query("select * from agent_prompt_versions"))).rejects.toThrow(/permission denied/);
  });
});

describe("health real", () => {
  it("reporta banco e sinaliza fila travada", async () => {
    const ok = await systemHealth(db);
    expect(ok.find((h) => h.key === "database")?.status).toBe("ok");
    expect(ok.find((h) => h.key === "jobs")?.status).toBe("ok");
    await pg.query("insert into system_jobs (kind, status, locked_at) values ('x', 'running', now() - interval '1 hour')");
    expect((await systemHealth(db)).find((h) => h.key === "jobs")).toMatchObject({ status: "degraded", detail: expect.stringContaining("1 travados") });
  });
});

describe("dead-letter (OPS-01)", () => {
  it("lista jobs mortos sem payload e reprocessa uma vez, com auditoria", async () => {
    const { listDeadJobs, requeueDeadJob } = await import("@/server/admin/control");
    const [{ id }] = (await pg.query<{ id: string }>(
      "insert into system_jobs (kind, payload, status, attempts, last_error) values ('x.teste', '{\"cpf\":\"segredo-pessoal-zz1\"}', 'dead', 5, 'boom') returning id",
    )).rows;
    const dead = await listDeadJobs(db);
    expect(dead.find((j) => j.id === id)).toMatchObject({ kind: "x.teste", attempts: 5, last_error: "boom" });
    expect(JSON.stringify(dead)).not.toContain("segredo-pessoal-zz1");
    expect(await requeueDeadJob(db, admin.id, id)).toBe(true);
    expect(await requeueDeadJob(db, admin.id, id)).toBe(false); // já não está morto
    expect((await pg.query("select status, attempts from system_jobs where id = $1", [id])).rows).toEqual([{ status: "pending", attempts: 0 }]);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where action = 'job.requeued' and resource_id = $1", [id])).rows;
    expect(n).toBe(1);
  });
});
