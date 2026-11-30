import type { PGlite } from "@electric-sql/pglite";
import { createHmac } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/**
 * HML-02 #3 — rotas Resend e Pluggy: marcador de dedupe e efeito confirmam na MESMA transação.
 * Falha no efeito ⇒ nada gravado ⇒ a reentrega do provedor aplica o efeito (antes ficava "duplicate" para sempre).
 */
const state = vi.hoisted(() => ({ db: null as Database | null, failOn: null as RegExp | null }));
vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, p) => (state.db as unknown as Record<string | symbol, unknown>)[p] }),
  isDatabaseConfigured: () => true,
}));
vi.mock("@/server/runtime", async (orig) => ({
  ...(await orig<typeof import("@/server/runtime")>()),
  bankProvider: () => ({
    verifyWebhook: (raw: string) => ({ ok: true, event: JSON.parse(raw) }),
  }),
}));

const RESEND_SECRET = `whsec_${Buffer.from("segredo-teste-resend").toString("base64")}`;

let pg: PGlite;
let base: Database;
let ws: string;
let owner: string;

/** Database que lança erro na primeira query que casar `state.failOn` (simula queda no meio do efeito). */
function flaky(db: Database): Database {
  return {
    ...db,
    asService: (fn) => db.asService((q) => fn({
      query: (async (sql: string, params?: unknown[]) => {
        if (state.failOn?.test(sql)) { state.failOn = null; throw new Error("falha injetada no efeito"); }
        return q.query(sql, params);
      }) as Queryable["query"],
    })),
  };
}

function resendRequest(id: string, body: string) {
  const ts = String(Math.floor(Date.now() / 1000));
  const key = Buffer.from(RESEND_SECRET.slice(6), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("http://localhost/api/webhooks/resend", {
    method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}`, "x-forwarded-for": "10.0.0.9" },
  });
}

beforeAll(async () => {
  pg = await createTestDb();
  base = pgliteDatabase(pg);
  state.db = flaky(base);
  const u = await createUser(pg, "webhook-atomico@x.test");
  ws = u.personalWorkspaceId;
  owner = u.id;
  process.env.RESEND_WEBHOOK_SECRET = RESEND_SECRET;
  process.env.PLUGGY_CLIENT_ID = "id-teste";
  process.env.PLUGGY_CLIENT_SECRET = "secret-teste";
});

beforeEach(async () => {
  state.failOn = null;
  await pg.exec("delete from rate_limits;");
});

describe("POST /api/webhooks/resend — atômico", () => {
  it("falha ao aplicar o status desfaz o marcador; reentrega aplica; terceira é duplicate", async () => {
    await pg.query(
      "insert into email_messages (idempotency_key, template, to_email, subject, status, provider, provider_message_id) values ('k-atom', 'welcome', 'a@x.test', 's', 'accepted', 'resend', 'em-atom-1')",
    );
    const { POST } = await import("@/app/api/webhooks/resend/route");
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "em-atom-1" } });

    state.failOn = /update email_messages/i;
    await expect(POST(resendRequest("msg-atom-1", body))).rejects.toThrow("falha injetada");
    expect((await pg.query("select 1 from provider_webhook_events where provider = 'resend' and provider_event_id = 'msg-atom-1'")).rows).toHaveLength(0);

    const ok = await POST(resendRequest("msg-atom-1", body));
    expect(await ok.json()).toEqual({ status: "ok" });
    const [{ status }] = (await pg.query<{ status: string }>("select status from email_messages where provider_message_id = 'em-atom-1'")).rows;
    expect(status).toBe("delivered");

    const dup = await POST(resendRequest("msg-atom-1", body));
    expect(await dup.json()).toEqual({ status: "duplicate" });
  });
});

describe("POST /api/webhooks/pluggy — atômico", () => {
  it("falha ao enfileirar a sincronização desfaz o marcador; reentrega enfileira uma vez", async () => {
    const [{ id: connId }] = (await pg.query<{ id: string }>(
      "insert into bank_connections (workspace_id, owner_id, provider, external_item_id, institution_name, status) values ($1, $2, 'pluggy', 'item-atom', 'Banco Teste', 'updated') returning id",
      [ws, owner],
    )).rows;
    const { POST } = await import("@/app/api/webhooks/pluggy/route");
    const req = () => new Request("http://localhost/api/webhooks/pluggy", {
      method: "POST", body: JSON.stringify({ eventId: "pl-atom-1", event: "item/updated", itemId: "item-atom" }), headers: { "x-forwarded-for": "10.0.0.8" },
    });

    state.failOn = /insert into system_jobs/i;
    await expect(POST(req())).rejects.toThrow("falha injetada");
    expect((await pg.query("select 1 from provider_webhook_events where provider = 'pluggy' and provider_event_id = 'pl-atom-1'")).rows).toHaveLength(0);

    expect(await (await POST(req())).json()).toEqual({ status: "queued" });
    expect(await (await POST(req())).json()).toEqual({ status: "duplicate" });
    const jobs = (await pg.query("select 1 from system_jobs where kind = 'open_finance.sync' and payload->>'connectionId' = $1", [connId])).rows;
    expect(jobs).toHaveLength(1);
  });

  it("item/deleted revoga só a conexão do item, na mesma transação do marcador", async () => {
    const { POST } = await import("@/app/api/webhooks/pluggy/route");
    const r = await POST(new Request("http://localhost/api/webhooks/pluggy", {
      method: "POST", body: JSON.stringify({ eventId: "pl-atom-del", event: "item/deleted", itemId: "item-atom" }), headers: { "x-forwarded-for": "10.0.0.8" },
    }));
    expect(await r.json()).toEqual({ status: "processed" });
    const [{ status }] = (await pg.query<{ status: string }>("select status from bank_connections where external_item_id = 'item-atom'")).rows;
    expect(status).toBe("revoked");
  });
});
