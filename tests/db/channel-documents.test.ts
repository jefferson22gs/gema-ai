import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Database } from "@/lib/db/types";
import { storeChannelDocument, type PutObject } from "@/server/services/documents";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let owner: Awaited<ReturnType<typeof createUser>>;
let member: Awaited<ReturnType<typeof createUser>>;
let workspaceId: string;
const bytes = new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF"));
const file = (sourceMessageId: string) => ({ fileName: "arquivo.pdf", declaredMime: "application/pdf", bytes, sourceMessageId, source: "whatsapp" as const });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  owner = await createUser(pg, "owner@channel-doc.test");
  member = await createUser(pg, "member@channel-doc.test");
  workspaceId = await asUser(pg, owner.id, async (q) => (await q.query<{ id: string }>("select public.create_workspace('Equipe', 'business') as id")).rows[0].id);
  const invite = await db.asUser(owner.id, (q) => createInvitation(q, { workspaceId, invitedBy: owner.id, email: "member@channel-doc.test", role: "manager" }));
  await db.asUser(member.id, (q) => acceptInvitation(q, invite.token));
});

describe("documentos do canal: integridade e isolamento", () => {
  it("duas entregas concorrentes deixam um documento e apenas um objeto", async () => {
    const objects = new Set<string>();
    let uploads = 0;
    let release!: () => void;
    const bothUploaded = new Promise<void>((resolve) => { release = resolve; });
    const put: PutObject = async (path) => {
      objects.add(path);
      if (++uploads === 2) release();
      await bothUploaded;
      return true;
    };
    const remove = async (path: string) => { objects.delete(path); };
    const actor = { userId: owner.id, workspaceId };
    const results = await Promise.all([
      storeChannelDocument(db, actor, file("concurrent"), put, remove),
      storeChannelDocument(db, actor, file("concurrent"), put, remove),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["duplicate", "stored"]);
    expect(objects.size).toBe(1);
    const rows = await db.asUser(owner.id, (q) => q.query<{ storage_path: string }>("select storage_path from documents where workspace_id = $1 and source_message_id = $2", [workspaceId, "concurrent"]));
    expect(rows).toHaveLength(1);
    expect(objects.has(rows[0].storage_path)).toBe(true);
  });

  it("gestor do mesmo workspace não lê nem altera documento privado de outro titular", async () => {
    const rows = await db.asUser(member.id, (q) => q.query("select id from documents where workspace_id = $1 and source_message_id = $2", [workspaceId, "concurrent"]));
    expect(rows).toEqual([]);
    const updated = await db.asUser(member.id, (q) => q.query("update documents set file_name = 'alterado.pdf' where workspace_id = $1 and source_message_id = $2 returning id", [workspaceId, "concurrent"]));
    expect(updated).toEqual([]);
  });
});
