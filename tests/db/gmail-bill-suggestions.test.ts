import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { asAnon, asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let owner: Awaited<ReturnType<typeof createUser>>;
let manager: Awaited<ReturnType<typeof createUser>>;
let stranger: Awaited<ReturnType<typeof createUser>>;
let workspaceId: string;
let suggestionId: string;
const LINE = "00190000090000000000000000000174216560000015990"; // sintética, DV válido

const insert = (q: Queryable, ws: string, ownerId: string, line = LINE) =>
  q.query<{ id: string }>(
    `insert into gmail_bill_suggestions (workspace_id, owner_id, gmail_message_id, subject, digitable_line, boleto_kind, amount_cents, due_on)
     values ($1, $2, 'msg-1', 'Fatura', $3, 'bancario', 15990, '2026-12-10') returning id`,
    [ws, ownerId, line],
  );

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  owner = await createUser(pg, "owner@gmail-bills.test");
  manager = await createUser(pg, "manager@gmail-bills.test");
  stranger = await createUser(pg, "stranger@gmail-bills.test");
  workspaceId = await asUser(pg, owner.id, async (q) => (await q.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  const invite = await db.asUser(owner.id, (q) => createInvitation(q, { workspaceId, invitedBy: owner.id, email: "manager@gmail-bills.test", role: "manager" }));
  await db.asUser(manager.id, (q) => acceptInvitation(q, invite.token));
  [{ id: suggestionId }] = await db.asUser(owner.id, (q) => insert(q, workspaceId, owner.id));
});

describe("gmail_bill_suggestions: RLS só do titular (MAIL-01)", () => {
  it("titular lê a própria sugestão", async () => {
    const rows = await db.asUser(owner.id, (q) => q.query("select id from gmail_bill_suggestions where id = $1", [suggestionId]));
    expect(rows).toHaveLength(1);
  });

  it("gestor do MESMO workspace não lê, não altera e não apaga", async () => {
    expect(await db.asUser(manager.id, (q) => q.query("select id from gmail_bill_suggestions"))).toEqual([]);
    expect(await db.asUser(manager.id, (q) => q.query("update gmail_bill_suggestions set status = 'dismissed' where id = $1 returning id", [suggestionId]))).toEqual([]);
    expect(await db.asUser(manager.id, (q) => q.query("delete from gmail_bill_suggestions where id = $1 returning id", [suggestionId]))).toEqual([]);
  });

  it("ninguém cria sugestão em nome de outro titular nem em workspace alheio", async () => {
    await expect(db.asUser(manager.id, (q) => insert(q, workspaceId, owner.id, "34191234546789012345767890123457137370000010000"))).rejects.toThrow();
    await expect(db.asUser(stranger.id, (q) => insert(q, workspaceId, stranger.id, "34191234546789012345767890123457137370000010000"))).rejects.toThrow();
  });

  it("anon não alcança a tabela", async () => {
    await expect(asAnon(pg, (q) => q.query("select 1 from gmail_bill_suggestions"))).rejects.toThrow();
  });

  it("titular não altera dados extraídos do e-mail; só a decisão, e uma única vez", async () => {
    await expect(db.asUser(owner.id, (q) => q.query("update gmail_bill_suggestions set amount_cents = 1 where id = $1", [suggestionId]))).rejects.toThrow();
    await expect(db.asUser(owner.id, (q) => q.query("update gmail_bill_suggestions set digitable_line = $2 where id = $1", [suggestionId, LINE]))).rejects.toThrow();
    const decided = await db.asUser(owner.id, (q) => q.query("update gmail_bill_suggestions set status = 'dismissed', decided_at = now() where id = $1 returning id", [suggestionId]));
    expect(decided).toHaveLength(1);
    const again = await db.asUser(owner.id, (q) => q.query("update gmail_bill_suggestions set status = 'confirmed' where id = $1 returning id", [suggestionId]));
    expect(again).toEqual([]);
  });

  it("sugestão nasce como 'suggested' e não pode apontar lançamento de outro workspace", async () => {
    await expect(db.asUser(owner.id, (q) => q.query(
      `insert into gmail_bill_suggestions (workspace_id, owner_id, gmail_message_id, digitable_line, boleto_kind, status)
       values ($1, $2, 'msg-2', '836400000011234500010009000000000000000000010009', 'arrecadacao', 'confirmed')`, [workspaceId, owner.id],
    ))).rejects.toThrow();
    const [{ id }] = await db.asUser(owner.id, (q) => insert(q, workspaceId, owner.id, "818800000009879000000006000000000000000000000051"));
    const [{ id: foreignTx }] = await db.asUser(stranger.id, (q) => q.query<{ id: string }>(
      "insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on) values ($1, $2, 'expense', 'x', 100, '2026-12-01') returning id",
      [stranger.personalWorkspaceId, stranger.id],
    ));
    await expect(db.asUser(owner.id, (q) => q.query("update gmail_bill_suggestions set status = 'confirmed', transaction_id = $2 where id = $1", [id, foreignTx]))).rejects.toThrow();
  });

  it("o mesmo boleto (linha) não gera duas sugestões para o titular", async () => {
    await expect(db.asUser(owner.id, (q) => insert(q, workspaceId, owner.id))).rejects.toThrow();
  });

  it("documents aceita a nova origem google_drive sem invalidar as anteriores", async () => {
    const { rows } = await pg.query<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'documents_source_check'");
    expect(rows[0].def).toMatch(/upload.*whatsapp.*google_drive/);
    const integ = await pg.query<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'integrations_provider_check'");
    expect(integ.rows[0].def).toMatch(/google_calendar.*google_contacts.*google_gmail.*google_drive/);
  });
});
