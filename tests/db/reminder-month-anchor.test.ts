import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { localDateString, zonedToUtc } from "@/lib/time";
import { createReminder, dispatchDueReminders } from "@/server/services/reminders";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** HML-02 #9: lembrete mensal do dia 31 dispara 31/01, 28/02, 31/03, 30/04 — não fica preso no 28. */
let pg: PGlite;
let db: Database;
let user: { id: string; personalWorkspaceId: string };
const TZ = "America/Sao_Paulo";

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  user = await createUser(pg, "lembrete31@x.test");
});

describe("lembrete mensal no dia 31", () => {
  it("dispatcher preserva o dia original através de fevereiro", async () => {
    const first = zonedToUtc("2026-01-31", "09:00", TZ);
    const ctx = { userId: user.id, workspaceId: user.personalWorkspaceId, timezone: TZ, now: new Date("2026-01-20T12:00:00Z"), channel: "dashboard" as const };
    const { reminder } = await db.asUser(user.id, (q) => createReminder({ q, ctx }, { title: "Pagar aluguel", remindAt: first, recurrence: "monthly" }));
    const [{ anchor_day }] = (await pg.query<{ anchor_day: number }>("select anchor_day from reminders where id = $1", [reminder.id])).rows;
    expect(anchor_day).toBe(31);

    const seen: string[] = [];
    let now = first;
    for (let i = 0; i < 4; i++) {
      await db.asService((q) => dispatchDueReminders(q, now));
      const [{ remind_at }] = (await pg.query<{ remind_at: Date }>("select remind_at from reminders where id = $1", [reminder.id])).rows;
      seen.push(localDateString(new Date(remind_at), TZ));
      now = new Date(remind_at);
    }
    expect(seen).toEqual(["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
  });
});
