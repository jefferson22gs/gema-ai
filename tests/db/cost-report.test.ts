import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { costReport, currentRates, monthlyUsage } from "@/server/billing/cost-report";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let pago: { id: string; personalWorkspaceId: string };
let trial: { id: string; personalWorkspaceId: string };

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  pago = await createUser(pg, "pago@custo.test");
  trial = await createUser(pg, "trial@custo.test");
  await pg.query("update subscriptions set status = 'active', plan_id = 'complete' where workspace_id = $1", [pago.personalWorkspaceId]);
  await pg.query("insert into ai_usage (workspace_id, user_id, model, input_tokens, output_tokens, estimated_cost_usd, agent) values ($1, $2, 'm', 1, 1, 2, 'finance')", [pago.personalWorkspaceId, pago.id]);
  await pg.query("insert into provider_cost_rates (usd_brl_cents, per_email_cents, per_whatsapp_message_cents, per_bank_connection_month_cents, per_gb_storage_month_cents, fixed_per_workspace_month_cents, payment_fee_pct, payment_fee_fixed_cents, min_margin_pct, max_ai_share_pct) values (500, 1, 5, 300, 12, 100, 3, 50, 50, 60)");
});

describe("relatório de custos (SAAS-03)", () => {
  it("usa a configuração mais recente e calcula por workspace e por plano", async () => {
    const rates = await currentRates(db);
    expect(rates).toMatchObject({ usdBrlCents: 500, minMarginPct: 50 });
    const usage = await monthlyUsage(db);
    const p = usage.find((u) => u.workspaceId === pago.personalWorkspaceId)!;
    const [{ price }] = (await pg.query<{ price: number }>("select price_cents as price from plans where id = 'complete'")).rows;
    expect(p).toMatchObject({ planId: "complete", revenueCents: price, aiCostUsd: 2 });
    expect(usage.find((u) => u.workspaceId === trial.personalWorkspaceId)?.revenueCents).toBe(0);
    const report = (await costReport(db))!;
    const complete = report.plans.find((x) => x.planId === "complete")!;
    expect(complete.revenueCents).toBe(price);
    expect(complete.costCents).toBe(1000 + 100 + Math.round(price * 0.03) + 50 + 100); // IA + fixo×2 (trial também é o plano único) + taxa
    expect(report.total.margin).toBe(report.total.revenue - report.total.cost);
  });

  it("sinaliza clientes com margem abaixo do mínimo ou IA dominante", async () => {
    const report = (await costReport(db))!;
    const flagged = report.flagged.find((f) => f.workspaceId === pago.personalWorkspaceId);
    expect(flagged?.alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["ai_dominant"]));
  });

  it("conta mensagens de WhatsApp de todos os provedores gravados (Evolution, Meta Cloud, Whaileys), não do painel", async () => {
    const [{ id: conv }] = (await pg.query<{ id: string }>(
      "insert into conversations (workspace_id, owner_id, channel) values ($1, $2, 'whatsapp') returning id", [trial.personalWorkspaceId, trial.id],
    )).rows;
    for (const provider of ["evolution", "meta_cloud", "baileys_whaileys", "dashboard"]) {
      await pg.query("insert into messages (conversation_id, workspace_id, owner_id, role, content, provider) values ($1, $2, $3, 'user', 'oi', $4)", [conv, trial.personalWorkspaceId, trial.id, provider]);
    }
    const usage = await monthlyUsage(db);
    expect(usage.find((u) => u.workspaceId === trial.personalWorkspaceId)?.whatsappMessages).toBe(3);
  });

  it("configuração de custos é inacessível ao cliente", async () => {
    await expect(asUser(pg, pago.id, (tx) => tx.query("select * from provider_cost_rates"))).rejects.toThrow(/permission denied/);
  });
});
