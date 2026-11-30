import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { handleUserMessage } from "@/server/ai/orchestrator";
import { routeAgent, toolsForAgent } from "@/server/ai/agents";
import { createTestDb, createUser, asUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

let pg: PGlite;
let db: Database;
let ctx: ActorContext;
let personal: ActorContext;
let n = 0;
const msg = (text: string) => ({ provider: "dashboard" as const, providerMessageId: `biz-${++n}`, text });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  const u = await createUser(pg, "dona@empresa.test");
  const ws = await asUser(pg, u.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Loja', 'business') as id")).rows[0].id);
  ctx = { userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: new Date("2026-11-30T15:00:00Z"), channel: "dashboard" };
  personal = { ...ctx, workspaceId: u.personalWorkspaceId };
});

async function lastToolSummary(): Promise<string> {
  const [r] = (await pg.query<{ result: { summary?: string } | null; error: string | null }>(
    "select result, error from ai_tool_executions order by created_at desc limit 1",
  )).rows;
  return r.result?.summary ?? r.error ?? "";
}

describe("ferramentas do agente empresarial (BIZ-01/BIZ-02)", () => {
  it("agente empresarial disponível com ferramentas próprias e roteamento", () => {
    expect(routeAgent("como está meu pipeline de vendas?").key).toBe("business");
    const tools = toolsForAgent("business");
    for (const t of ["crm_pipeline_summary", "crm_find_account", "crm_create_lead", "biz_list_overdue", "biz_create_title", "biz_dre"]) expect(tools.has(t), t).toBe(true);
    expect(tools.has("create_expense")).toBe(false);
  });

  it("cadastra lead com oportunidade e o pipeline reflete o valor (sem duplicar no reenvio)", async () => {
    const model = new ScriptedModel(() => ({ functionCalls: [{ name: "crm_create_lead", args: { name: "Ana Souza", company: "Padaria Sol", opportunity_title: "Cardápio digital", opportunity_amount: "3.000" } }] }));
    const m = msg("cadastra a Ana da Padaria Sol, proposta de 3 mil");
    await handleUserMessage({ db, ctx, model, google: null }, m);
    await handleUserMessage({ db, ctx, model, google: null }, m);
    const [{ c }] = (await pg.query<{ c: number }>("select count(*)::int as c from crm_accounts where name = 'Ana Souza'")).rows;
    expect(c).toBe(1);

    const sum = new ScriptedModel(() => ({ functionCalls: [{ name: "crm_pipeline_summary", args: {} }] }));
    await handleUserMessage({ db, ctx, model: sum, google: null }, msg("como está o pipeline?"));
    expect(await lastToolSummary()).toMatch(/Novo: 1 \(R\$\s?3\.000,00\)/);
  });

  it("título a receber vencido aparece no resumo; DRE por competência vem do sistema", async () => {
    const create = new ScriptedModel(() => ({ functionCalls: [{ name: "biz_create_title", args: { kind: "receivable", description: "Consultoria", amount: 1500, due_date: "2026-11-20", competence_date: "2026-11-10" } }] }));
    await handleUserMessage({ db, ctx, model: create, google: null }, msg("lança a receber 1500 consultoria"));
    const overdue = new ScriptedModel(() => ({ functionCalls: [{ name: "biz_list_overdue", args: {} }] }));
    await handleUserMessage({ db, ctx, model: overdue, google: null }, msg("o que tenho a receber vencido?"));
    expect(await lastToolSummary()).toMatch(/A receber R\$\s?1\.500,00 \(vencido R\$\s?1\.500,00\)/);
    const dre = new ScriptedModel(() => ({ functionCalls: [{ name: "biz_dre", args: { month: "2026-11" } }] }));
    await handleUserMessage({ db, ctx, model: dre, google: null }, msg("resultado do mês"));
    expect(await lastToolSummary()).toMatch(/DRE 2026-11 \(competência\)/);
  });

  it("fora de workspace empresarial a ferramenta recusa com explicação, sem gravar", async () => {
    const model = new ScriptedModel(() => ({ functionCalls: [{ name: "crm_create_lead", args: { name: "Pessoal" } }] }));
    await handleUserMessage({ db, ctx: personal, model, google: null }, msg("cadastra lead Pessoal"));
    expect(await lastToolSummary()).toMatch(/empresariais/);
    const [{ c }] = (await pg.query<{ c: number }>("select count(*)::int as c from crm_accounts where name = 'Pessoal'")).rows;
    expect(c).toBe(0);
  });
});
