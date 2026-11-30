import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { createCard, createCardPurchase, listBills, payBill } from "@/server/services/cards";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** HML-02 #5: parcela futura ("projected") vira gasto realizado quando a fatura dela é quitada. */
let pg: PGlite;
let db: Database;
let ctx: ActorContext;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  const u = await createUser(pg, "parcelas@fin.test");
  ctx = { userId: u.id, workspaceId: u.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-11-26T15:00:00Z"), channel: "dashboard" };
});

const run = <T>(fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) =>
  db.asUser(ctx.userId, (q) => fn({ q, ctx }));

const statusByNumber = async (groupId: string) =>
  Object.fromEntries((await pg.query<{ installment_number: number; status: string }>(
    "select installment_number, status from transactions where installment_group_id = $1 order by installment_number", [groupId],
  )).rows.map((r) => [r.installment_number, r.status]));

describe("parcelas ao quitar a fatura", () => {
  it("pagamento parcial mantém projetada; quitação realiza só as parcelas daquela fatura", async () => {
    const card = await run((d) => createCard(d, { name: "Master", last4: "9876", limitCents: 900000, closingDay: 25, dueDay: 5 }));
    const p = await run((d) => createCardPurchase(d, { cardId: card.id, description: "Sofá", totalCents: 300000, installments: 3, purchaseDate: "2026-11-10" }));
    expect(await statusByNumber(p.groupId)).toEqual({ 1: "paid", 2: "projected", 3: "projected" });

    const dec = (await run((d) => listBills(d, card.id))).find((b) => b.reference === "2026-12")!;
    await run((d) => payBill(d, dec.id, 40000, "2027-01-05", undefined, "dec-parcial"));
    expect((await statusByNumber(p.groupId))[2]).toBe("projected");

    const r = await run((d) => payBill(d, dec.id, 60000, "2027-01-05", undefined, "dec-resto"));
    expect(r).toMatchObject({ paidCents: 100000, totalCents: 100000 });
    expect(await statusByNumber(p.groupId)).toEqual({ 1: "paid", 2: "paid", 3: "projected" });

    // Total da fatura não muda ao realizar a parcela (sem dupla contagem).
    const after = (await run((d) => listBills(d, card.id))).find((b) => b.reference === "2026-12")!;
    expect(Number(after.total_cents)).toBe(100000);
  });
});
