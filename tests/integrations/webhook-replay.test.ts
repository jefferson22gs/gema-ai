import type { PGlite } from "@electric-sql/pglite";
import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { MetaCloudProvider } from "@/server/messaging/meta";
import { acceptWebhook } from "@/server/messaging/ingest";
import { createTestDb } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";

/**
 * SEC-03 (anti-replay): Meta assina o corpo mas não um horário de envio. Um corpo antigo capturado, reenviado
 * depois que a dedupe expirar, não pode virar ação: a idade da mensagem (data informada pelo provedor) é checada.
 */
const SECRET = "teste-fake-meta-app";
let pg: PGlite;
let db: Database;
const meta = new MetaCloudProvider({ phoneNumberId: "PN", accessToken: "t", appSecret: SECRET }, (async () => new Response("{}")) as typeof fetch);

function body(id: string, unixSeconds: number) {
  return JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "PN" }, messages: [{ id, from: "5511912345678", type: "text", timestamp: String(unixSeconds), text: { body: "oi" } }] } }] }] });
}
const headers = (raw: string) => new Headers({ "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}` });
const jobs = async (id: string) => (await pg.query("select 1 from system_jobs where dedupe_key = $1", [`wa:meta_cloud:${id}`])).rows.length;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
});

describe("anti-replay de webhooks sem timestamp assinado", () => {
  it("mensagem recente é enfileirada; com data de 2 dias atrás ou no futuro é ignorada", async () => {
    const now = Math.floor(Date.now() / 1000);
    const fresh = body("wamid.FRESH", now - 60);
    const old = body("wamid.OLD", now - 2 * 86_400);
    const future = body("wamid.FUT", now + 3_600);
    expect(await acceptWebhook({ db, provider: meta }, fresh, headers(fresh))).toMatchObject({ status: "queued", queued: 1 });
    expect(await acceptWebhook({ db, provider: meta }, old, headers(old))).toMatchObject({ status: "ignored", queued: 0 });
    expect(await acceptWebhook({ db, provider: meta }, future, headers(future))).toMatchObject({ status: "ignored", queued: 0 });
    expect([await jobs("wamid.FRESH"), await jobs("wamid.OLD"), await jobs("wamid.FUT")]).toEqual([1, 0, 0]);
  });
});
