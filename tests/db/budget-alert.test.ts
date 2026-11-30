import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { budgetAlerts, createRule, runDueAutomations } from "@/server/automations/engine";
import { upsertBudget } from "@/server/services/finance";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bia: { id: string; personalWorkspaceId: string };
const tz = "America/Sao_Paulo";

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@orcamento.test");
  bia = await createUser(pg, "bia@orcamento.test");
});

describe("aviso de orçamento no limite (benchmark: 'orçamento de restaurantes em 80%')", () => {
  it("limiares 80% e 100%, sem arredondar para cima; orçamento sem limite ignorado", () => {
    const r = budgetAlerts([
      { id: "a", category: "Restaurantes", limitCents: 100_000, spentCents: 79_999 },
      { id: "b", category: "Mercado", limitCents: 100_000, spentCents: 80_000 },
      { id: "c", category: "Lazer", limitCents: 50_000, spentCents: 61_000 },
      { id: "d", category: "Zero", limitCents: 0, spentCents: 10 },
    ]);
    expect(r.map((x) => [x.category, x.threshold, x.pct])).toEqual([["Mercado", 80, 80], ["Lazer", 100, 122]]);
  });

  it("regra diária avisa uma vez por categoria e limiar no mês; depois avisa de novo ao estourar; não vê dados de outra pessoa", async () => {
    const ws = ana.personalWorkspaceId;
    const now = new Date("2026-11-10T12:00:00Z");
    const ctx = { userId: ana.id, workspaceId: ws, timezone: tz, now, channel: "dashboard" as const };
    const [{ id: cat }] = (await pg.query<{ id: string }>("select id from categories where workspace_id is null and slug = 'alimentacao'")).rows;
    await db.asUser(ana.id, (q) => upsertBudget({ q, ctx }, cat, 100_000));
    await asUser(pg, ana.id, (tx) => tx.query(
      "insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on, category_id) values ($1, $2, 'expense', 'Restaurante', 85000, '2026-11-05', $3)",
      [ws, ana.id, cat],
    ));
    // Gasto de outra pessoa (outro workspace) não entra no orçamento da Ana.
    await asUser(pg, bia.id, (tx) => tx.query(
      "insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on, category_id) values ($1, $2, 'expense', 'Bia', 900000, '2026-11-05', $3)",
      [bia.personalWorkspaceId, bia.id, cat],
    ));
    await db.asUser(ana.id, (q) => createRule(q, { workspaceId: ws, ownerId: ana.id, template: "budget_alert", channels: ["dashboard"], timezone: tz, now: new Date("2026-11-09T12:00:00Z") }));

    const alerts = async () => (await pg.query<{ title: string; body: string }>("select title, body from notification_outbox where user_id = $1 and kind = 'budget_alert' order by created_at", [ana.id])).rows;
    await runDueAutomations(db, now);
    await runDueAutomations(db, new Date("2026-11-11T23:30:00Z")); // dia seguinte, ainda 85%: não repete
    expect(await alerts()).toEqual([{ title: "Orçamento em 85%: Alimentação", body: expect.stringContaining("85%") }]);

    await asUser(pg, ana.id, (tx) => tx.query(
      "insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on, category_id) values ($1, $2, 'expense', 'Jantar', 20000, '2026-11-12', $3)",
      [ws, ana.id, cat],
    ));
    await runDueAutomations(db, new Date("2026-11-12T23:30:00Z"));
    const list = await alerts();
    expect(list).toHaveLength(2);
    expect(list[1].title).toBe("Orçamento estourado: Alimentação");
  });
});
