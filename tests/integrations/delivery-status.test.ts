import type { PGlite } from "@electric-sql/pglite";
import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { EvolutionProvider } from "@/server/messaging/evolution";
import { acceptWebhook } from "@/server/messaging/ingest";
import { MetaCloudProvider } from "@/server/messaging/meta";
import { createTestDb, createUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";

/** WA-08: status de entrega/leitura dos avisos enviados pelo WhatsApp. */
const APP = "teste-fake-meta-status";
let pg: PGlite;
let db: Database;
let outboxId: string;
const meta = new MetaCloudProvider({ phoneNumberId: "PN", accessToken: "t", appSecret: APP }, (async () => new Response("{}")) as typeof fetch);
const evo = new EvolutionProvider({ baseUrl: "https://evo.test", instanceToken: "t", instance: "gema-ai", webhookSecret: "teste-fake-evo-status" }, (async () => new Response("{}")) as typeof fetch);

const metaStatus = (statuses: { id: string; status: string }[]) => {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "PN" }, statuses } }] }] });
  return { raw, headers: new Headers({ "x-hub-signature-256": `sha256=${createHmac("sha256", APP).update(raw).digest("hex")}` }) };
};
const status = async (msgId: string, provider = "meta_cloud") =>
  (await pg.query<{ status: string }>("select status from notification_deliveries where provider = $1 and provider_message_id = $2", [provider, msgId])).rows[0]?.status;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  const u = await createUser(pg, "status@wa.test");
  outboxId = (await pg.query<{ id: string }>(
    "insert into notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key) values ($1, $2, 'x', 't', 'b', '{whatsapp}', 'd1') returning id",
    [u.personalWorkspaceId, u.id],
  )).rows[0].id;
  await pg.query(
    `insert into notification_deliveries (outbox_id, channel, provider, provider_message_id, status) values
     ($1, 'whatsapp', 'meta_cloud', 'wamid.A', 'accepted'), ($1, 'whatsapp', 'meta_cloud', 'wamid.B', 'accepted'),
     ($1, 'whatsapp', 'evolution', 'wamid.A', 'accepted'), ($1, 'whatsapp', 'evolution', 'EVO-1', 'accepted')`,
    [outboxId],
  );
});

describe("status de entrega do WhatsApp (WA-08)", () => {
  it("Meta: entregue e depois lida; evento atrasado não rebaixa; só a mensagem e o provedor informados mudam", async () => {
    const d = metaStatus([{ id: "wamid.A", status: "delivered" }]);
    await acceptWebhook({ db, provider: meta }, d.raw, d.headers);
    expect(await status("wamid.A")).toBe("delivered");
    const r = metaStatus([{ id: "wamid.A", status: "read" }]);
    await acceptWebhook({ db, provider: meta }, r.raw, r.headers);
    const late = metaStatus([{ id: "wamid.A", status: "delivered" }, { id: "wamid.A", status: "failed" }]);
    await acceptWebhook({ db, provider: meta }, late.raw, late.headers);
    const rows = (await pg.query<{ provider: string; provider_message_id: string; status: string }>(
      "select provider, provider_message_id, status from notification_deliveries order by provider, provider_message_id",
    )).rows.map((x) => `${x.provider}:${x.provider_message_id}:${x.status}`);
    expect(rows).toEqual(["evolution:EVO-1:accepted", "evolution:wamid.A:accepted", "meta_cloud:wamid.A:read", "meta_cloud:wamid.B:accepted"]);
  });

  it("Meta: falha antes da entrega fica registrada", async () => {
    const f = metaStatus([{ id: "wamid.B", status: "failed" }]);
    await acceptWebhook({ db, provider: meta }, f.raw, f.headers);
    expect(await status("wamid.B")).toBe("failed");
  });

  it("Evolution: messages.update com DELIVERY_ACK e READ; assinatura inválida não altera nada", async () => {
    const body = (st: string) => JSON.stringify({ event: "messages.update", instance: "gema-ai", data: { keyId: "EVO-1", fromMe: true, status: st } });
    expect((await acceptWebhook({ db, provider: evo }, body("READ"), new Headers({ "x-evo-secret": "errado" }))).status).toBe("rejected");
    expect((await pg.query("select status from notification_deliveries where provider = 'evolution' and provider_message_id = 'EVO-1'")).rows).toEqual([{ status: "accepted" }]);
    await acceptWebhook({ db, provider: evo }, body("DELIVERY_ACK"), new Headers({ "x-evo-secret": "teste-fake-evo-status" }));
    expect((await pg.query("select status from notification_deliveries where provider = 'evolution' and provider_message_id = 'EVO-1'")).rows).toEqual([{ status: "delivered" }]);
    await acceptWebhook({ db, provider: evo }, body("READ"), new Headers({ "x-evo-secret": "teste-fake-evo-status" }));
    expect((await pg.query("select status from notification_deliveries where provider = 'evolution' and provider_message_id = 'EVO-1'")).rows).toEqual([{ status: "read" }]);
  });
});
