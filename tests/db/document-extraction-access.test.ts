import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/db/types";
import { createTestDb, createUser, asUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

const state = vi.hoisted(() => ({ db: null as Database | null, session: null as unknown, downloads: 0, extractions: 0 }));
vi.mock("@/lib/db", () => ({ db: new Proxy({}, { get: (_, key) => (state.db as unknown as Record<string | symbol, unknown>)[key] }) }));
vi.mock("@/server/session", () => ({ getSession: async () => state.session, actorContext: (s: { userId: string; workspace: { id: string } }) => ({ userId: s.userId, workspaceId: s.workspace.id, timezone: "America/Sao_Paulo", now: new Date(), channel: "dashboard" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ storage: { from: () => ({ download: async () => { state.downloads++; return { data: new Blob(["%PDF-1.4"]), error: null }; } }) } }) }));
vi.mock("@/server/ai/extraction", () => ({ getExtractor: () => ({ model: "teste", extract: async () => { state.extractions++; return { merchant: null, total: null, currency: null, date: null, due_date: null, category_slug: null, confidence: 0.5 }; } }) }));
vi.mock("@/server/ai/orchestrator", () => ({ checkAiLimits: async () => null, recordAiUsage: async () => undefined }));
vi.mock("@/server/admin/control", () => ({ isEnabled: async () => true }));

let pg: Awaited<ReturnType<typeof createTestDb>>;
let owner: Awaited<ReturnType<typeof createUser>>;
let viewer: Awaited<ReturnType<typeof createUser>>;
let ws: string;
let id: string;
beforeAll(async () => {
  pg = await createTestDb(); state.db = pgliteDatabase(pg);
  owner = await createUser(pg, "owner@extract.test");
  viewer = await createUser(pg, "viewer@extract.test");
  ws = await asUser(pg, owner.id, async (q) => (await q.query<{ id: string }>("select public.create_workspace('Documentos', 'business') as id")).rows[0].id);
  await pg.query("insert into workspace_members (workspace_id,user_id,role) values ($1,$2,'viewer')", [ws,viewer.id]);
  id = (await pg.query<{ id: string }>("insert into documents (workspace_id,owner_id,visibility,storage_path,file_name,mime_type,size_bytes) values ($1,$2,'workspace',$3,'doc.pdf','application/pdf',10) returning id", [ws,owner.id,`${ws}/${owner.id}/doc.pdf`])).rows[0].id;
});
afterAll(async () => { await pg.close(); });
const call = async () => {
  const { POST } = await import("@/app/api/documents/[id]/extract/route");
  return POST(new Request("http://localhost/api/documents/extract", { method: "POST", headers: { origin: "http://localhost", host: "localhost" } }), { params: Promise.resolve({ id }) });
};
describe("HML-02-10: autorização da extração", () => {
  it("visualizador lê documento compartilhado, mas não extrai nem consome Storage/IA", async () => {
    state.session = { userId: viewer.id, workspace: { id: ws } };
    expect(await state.db!.asUser(viewer.id, q => q.query("select id from documents where id=$1", [id]))).toHaveLength(1);
    expect((await call()).status).toBe(403);
    expect(state.downloads).toBe(0); expect(state.extractions).toBe(0);
    expect((await pg.query("select status from documents where id=$1", [id])).rows).toEqual([{ status: "uploaded" }]);
  });
  it("titular autorizado extrai e conserva a titularidade", async () => {
    state.session = { userId: owner.id, workspace: { id: ws } };
    expect((await call()).status).toBe(200);
    expect((await pg.query("select owner_id,workspace_id from document_extractions where document_id=$1", [id])).rows).toEqual([{ owner_id: owner.id, workspace_id: ws }]);
  });
});
