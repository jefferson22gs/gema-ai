import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { handleUserMessage } from "@/server/ai/orchestrator";
import { cancelPlan, listPlans, planCalls, planStatus } from "@/server/ai/plans";
import { costUsd, pickRoute } from "@/server/ai/routing";
import { createTestDb, createUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

let pg: PGlite;
let db: Database;
let ctx: ActorContext;
let other: ActorContext;
let n = 0;
const msg = (text: string) => ({ provider: "dashboard" as const, providerMessageId: `m-${++n}`, from: "dashboard", text });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  const u = await createUser(pg, "plan@example.test");
  const o = await createUser(pg, "outro@example.test");
  ctx = { userId: u.id, workspaceId: u.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" };
  other = { ...ctx, userId: o.id, workspaceId: o.personalWorkspaceId };
});

beforeEach(async () => {
  await pg.exec("delete from ai_model_routes;");
});

describe("planos multi-etapa (AI-05)", () => {
  it("normaliza dependências: só para passos anteriores", () => {
    const p = planCalls([
      { name: "a", args: { x: 1 } },
      { name: "b", args: { _depends_on: 0, y: 2 } },
      { name: "c", args: { _depends_on: 5 } },
      { name: "d", args: { _depends_on: 3 } },
    ]);
    expect(p.map((s) => s.dependsOn)).toEqual([undefined, 0, undefined, undefined]);
    expect(p[1].args).toEqual({ y: 2 });
    expect(planStatus(["succeeded", "succeeded"])).toBe("completed");
    expect(planStatus(["succeeded", "failed"])).toBe("partial");
    expect(planStatus(["succeeded", "awaiting_confirmation"])).toBe("awaiting_confirmation");
    expect(planStatus(["failed", "skipped"])).toBe("failed");
  });

  it("pedido composto vira plano com passos e trace; reenvio não duplica ações", async () => {
    const model = new ScriptedModel(() => ({
      functionCalls: [
        { name: "create_expense", args: { items: [{ description: "Almoço", amount: 85, category_slug: "alimentacao", relative_day: "hoje" }] } },
        { name: "create_task", args: { title: "Pagar boleto" } },
      ],
    }));
    const m = msg("gastei 85 no almoço e cria tarefa pagar boleto");
    await handleUserMessage({ db, ctx, model, google: null }, m);
    await handleUserMessage({ db, ctx, model, google: null }, m);
    const plans = await listPlans(db, ctx);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ status: "completed", agent: expect.any(String) });
    expect(plans[0].trace_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(plans[0].steps.map((s) => [s.tool_name, s.status])).toEqual([["create_expense", "succeeded"], ["create_task", "succeeded"]]);
    const [{ c }] = (await pg.query<{ c: number }>("select count(*)::int as c from transactions where description = 'Almoço'")).rows;
    expect(c).toBe(1);
  });

  it("passo dependente de um passo que falhou é pulado, não executado às cegas", async () => {
    const model = new ScriptedModel(() => ({
      functionCalls: [
        { name: "complete_task", args: { title: "tarefa que não existe xyz" } },
        { name: "create_task", args: { title: "Depois da anterior", _depends_on: 0 } },
      ],
    }));
    await handleUserMessage({ db, ctx, model, google: null }, msg("conclui a xyz e depois cria outra"));
    const [p] = await listPlans(db, ctx);
    expect(p.status).toBe("failed");
    expect(p.steps.map((s) => s.status)).toEqual(["failed", "skipped"]);
    const [{ c }] = (await pg.query<{ c: number }>("select count(*)::int as c from tasks where title = 'Depois da anterior'")).rows;
    expect(c).toBe(0);
  });

  it("plano aguardando confirmação pode ser cancelado só pelo titular", async () => {
    const model = new ScriptedModel(() => ({
      functionCalls: [
        { name: "create_task", args: { title: "Primeiro passo" } },
        { name: "create_contact", args: { name: "Fornecedor X", phone: "+5511988887777" } },
      ],
    }));
    await handleUserMessage({ db, ctx, model, google: null }, msg("cria tarefa e salva contato"));
    const [p] = await listPlans(db, ctx);
    expect(p.status).toBe("awaiting_confirmation");
    expect(await cancelPlan(db, other, p.id)).toBe(0);
    expect(await cancelPlan(db, ctx, p.id)).toBe(1);
    const [after] = await listPlans(db, ctx);
    expect(after.status).toBe("cancelled");
    expect(after.steps.map((s) => s.status)).toEqual(["succeeded", "cancelled"]);
    const [{ status }] = (await pg.query<{ status: string }>("select status from ai_tool_executions where tool_name = 'create_contact'")).rows;
    expect(status).toBe("cancelled");
    expect(await listPlans(db, other)).toEqual([]);
  });

  it("uma ação só não cria plano", async () => {
    const before = (await listPlans(db, ctx)).length;
    const model = new ScriptedModel(() => ({ functionCalls: [{ name: "create_task", args: { title: "Sozinha" } }] }));
    await handleUserMessage({ db, ctx, model, google: null }, msg("cria tarefa sozinha"));
    expect((await listPlans(db, ctx)).length).toBe(before);
  });
});

describe("roteamento de modelo e custo por agente (AI-07)", () => {
  const routes = [
    { agent: "*", task_kind: "*", model: "padrao", input_price_per_mtok: 1, output_price_per_mtok: 2 },
    { agent: "finance", task_kind: "*", model: "fin", input_price_per_mtok: 3, output_price_per_mtok: 4 },
    { agent: "*", task_kind: "multimodal", model: "visao", input_price_per_mtok: null, output_price_per_mtok: null },
    { agent: "finance", task_kind: "multimodal", model: "fin-visao", input_price_per_mtok: 5, output_price_per_mtok: 6 },
  ];

  it("precedência: agente+tarefa > agente > tarefa > padrão", () => {
    expect(pickRoute(routes, "finance", "multimodal")?.model).toBe("fin-visao");
    expect(pickRoute(routes, "finance", "chat")?.model).toBe("fin");
    expect(pickRoute(routes, "agenda", "multimodal")?.model).toBe("visao");
    expect(pickRoute(routes, "agenda", "chat")?.model).toBe("padrao");
    expect(pickRoute([], "agenda", "chat")).toBeNull();
  });

  it("custo usa o preço da rota", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 500_000 }, { input_price_per_mtok: 3, output_price_per_mtok: 4 })).toBe(5);
  });

  it("orquestrador usa o modelo roteado e grava uso por agente com o preço da rota", async () => {
    await pg.query("insert into ai_model_routes (agent, task_kind, model, input_price_per_mtok, output_price_per_mtok) values ('finance', '*', 'modelo-financeiro', 10, 20)");
    const base = new ScriptedModel(() => ({ text: "base" }));
    const routed = new ScriptedModel(() => ({ text: "roteado", usage: { inputTokens: 1000, outputTokens: 1000 } }));
    const used: string[] = [];
    await handleUserMessage(
      { db, ctx, model: base, google: null, modelFactory: (name) => { used.push(name); return routed; } },
      { ...msg("quanto gastei este mês no cartão?"), agent: "finance" },
    );
    expect(used).toEqual(["modelo-financeiro"]);
    expect(base.calls).toHaveLength(0);
    const [u] = (await pg.query<{ agent: string; task_kind: string; cost: string }>(
      "select agent, task_kind, estimated_cost_usd::text as cost from ai_usage order by id desc limit 1",
    )).rows;
    expect(u).toEqual({ agent: "finance", task_kind: "chat", cost: "0.030000" });
  });

  it("rotas e uso não são acessíveis ao cliente", async () => {
    const { asUser } = await import("../db/harness");
    await expect(asUser(pg, ctx.userId, (tx) => tx.query("select * from ai_model_routes"))).rejects.toThrow(/permission denied/);
  });
});
