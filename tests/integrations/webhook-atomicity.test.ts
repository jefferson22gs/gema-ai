import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import { acceptWebhook } from "@/server/messaging/ingest";
import type { MessagingProvider } from "@/server/messaging/types";
import { createTestDb } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
beforeAll(async () => { pg = await createTestDb(); db = pgliteDatabase(pg); });

describe("HML-02 #3: aceite atômico de webhook", () => {
  it("falha no segundo job desfaz marcador e primeiro job; reentrega recupera todo o lote", async () => {
    const provider = {
      name: "evolution",
      receive: async () => ({ verified: true, eventId: "atomic-batch", events: ["atomic-1", "atomic-2"].map((id) => ({
        providerMessageId: id, from: "+5511999999999", fromMe: false, type: "text", text: "oi", timestamp: new Date(),
      })) }),
    } as unknown as MessagingProvider;
    let jobs = 0;
    const failing: Database = {
      ...db,
      asService: (fn) => db.asService((q) => fn({
        query: (async (sql: string, params?: unknown[]) => {
          if (/insert into system_jobs/i.test(sql) && ++jobs === 2) throw new Error("falha injetada no segundo job");
          return q.query(sql, params);
        }) as Queryable["query"],
      })),
    };
    await expect(acceptWebhook({ db: failing, provider }, "{}", new Headers())).rejects.toThrow("falha injetada");
    expect((await pg.query("select id from provider_webhook_events where provider_event_id = 'atomic-batch'")).rows).toHaveLength(0);
    expect((await pg.query("select id from system_jobs where dedupe_key like 'wa:evolution:atomic-%'")).rows).toHaveLength(0);
    expect(await acceptWebhook({ db, provider }, "{}", new Headers())).toEqual({ status: "queued", queued: 2 });
    expect(await acceptWebhook({ db, provider }, "{}", new Headers())).toEqual({ status: "duplicate", queued: 0 });
    expect((await pg.query("select id from system_jobs where dedupe_key like 'wa:evolution:atomic-%'")).rows).toHaveLength(2);
  });
});
