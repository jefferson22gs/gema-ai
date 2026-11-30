import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { listDevices, removeSubscription, saveSubscription } from "@/server/notifications/push-subscriptions";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let ana: { id: string };
let bob: { id: string };
const keys = { p256dh: "B".repeat(87), auth: "A".repeat(22) };
const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/token-${n}`, keys });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@push.test");
  bob = await createUser(pg, "bob@push.test");
});

describe("inscrição Web Push (UX-06)", () => {
  it("grava, é idempotente por endpoint e transfere o aparelho para o novo usuário", async () => {
    await saveSubscription(db, ana.id, sub(1), "Chrome Android");
    await saveSubscription(db, ana.id, sub(1), "Chrome Android");
    expect(await listDevices(db, ana.id)).toHaveLength(1);
    await saveSubscription(db, bob.id, sub(1), "Chrome Android");
    expect(await listDevices(db, ana.id)).toHaveLength(0);
    expect(await listDevices(db, bob.id)).toHaveLength(1);
  });

  it("recusa endpoint fora de serviço de push conhecido, http e chaves malformadas", async () => {
    await expect(saveSubscription(db, ana.id, { endpoint: "https://evil.example.com/x", keys }, null)).rejects.toThrow(/não reconhecido/);
    await expect(saveSubscription(db, ana.id, { endpoint: "http://fcm.googleapis.com/x", keys }, null)).rejects.toThrow();
    await expect(saveSubscription(db, ana.id, { endpoint: sub(2).endpoint, keys: { p256dh: "x", auth: "y" } }, null)).rejects.toThrow();
    await expect(saveSubscription(db, ana.id, null, null)).rejects.toThrow();
  });

  it("limita 10 aparelhos por usuário e só o dono remove", async () => {
    for (let i = 10; i < 22; i++) await saveSubscription(db, ana.id, sub(i), null);
    expect(await listDevices(db, ana.id)).toHaveLength(10);
    expect(await removeSubscription(db, bob.id, sub(21).endpoint)).toBe(false);
    expect(await removeSubscription(db, ana.id, sub(21).endpoint)).toBe(true);
  });

  it("tabela inacessível ao cliente diretamente", async () => {
    await expect(asUser(pg, ana.id, (tx) => tx.query("select * from push_subscriptions"))).rejects.toThrow(/permission denied/);
  });
});
