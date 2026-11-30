import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/db/types";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/**
 * Testes dos route handlers reais (SEC-03): autenticação, permissão de módulo, rate limit e respostas de erro.
 * `@/lib/db` aponta para o PGlite e a sessão é controlada pelo teste; o resto do código roda como em produção.
 */
const state = vi.hoisted(() => ({ db: null as Database | null, session: null as unknown }));
vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, p) => (state.db as unknown as Record<string | symbol, unknown>)[p] }),
  isDatabaseConfigured: () => true,
}));
vi.mock("@/server/session", async (orig) => ({
  ...(await orig<typeof import("@/server/session")>()),
  getSession: async () => state.session,
}));

let pg: PGlite;
let dona: { id: string; personalWorkspaceId: string };
let leitor: { id: string; personalWorkspaceId: string };
let empresa: string;

const session = (u: { id: string }, ws: string, kind = "business") => ({
  userId: u.id, email: "x@test", workspace: { id: ws, name: "W", kind, role: "owner", plan_id: "premium" }, workspaces: [], profile: { timezone: "America/Sao_Paulo" },
});

beforeAll(async () => {
  pg = await createTestDb();
  state.db = pgliteDatabase(pg);
  dona = await createUser(pg, "dona@routes.test");
  leitor = await createUser(pg, "leitor@routes.test");
  empresa = await asUser(pg, dona.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Empresa', 'business') as id")).rows[0].id);
  // Colaborador sem reports.export (papel "member").
  const inv = await state.db.asUser(dona.id, (q) => createInvitation(q, { workspaceId: empresa, invitedBy: dona.id, email: "leitor@routes.test", role: "member" }));
  await state.db.asUser(leitor.id, (q) => acceptInvitation(q, inv.token));
});

beforeEach(async () => {
  await pg.exec("delete from rate_limits;");
});

describe("GET /api/export/transactions", () => {
  it("401 sem sessão", async () => {
    state.session = null;
    const { GET } = await import("@/app/api/export/transactions/route");
    expect((await GET()).status).toBe(401);
  });

  it("403 sem permissão reports.export; 200 com CSV para o titular; 429 após o limite", async () => {
    const { GET } = await import("@/app/api/export/transactions/route");
    state.session = session(leitor, empresa);
    const denied = await GET();
    expect(denied.status).toBe(403);
    expect((await denied.json()).code).toBe("forbidden");

    state.session = session(dona, dona.personalWorkspaceId, "personal");
    const ok = await GET();
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/csv");
    expect(ok.headers.get("x-export-truncated")).toBe("false");

    for (let i = 0; i < 29; i++) await GET();
    expect((await GET()).status).toBe(429);
  });
});

describe("GET /api/account/export", () => {
  it("401 sem sessão; 200 com dados só do titular; limite de 3 por hora", async () => {
    const { GET } = await import("@/app/api/account/export/route");
    state.session = null;
    expect((await GET()).status).toBe(401);
    state.session = session(dona, dona.personalWorkspaceId, "personal");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.format).toBe("gema-ai-export/v2");
    expect(body.profile.id).toBe(dona.id);
    expect(JSON.stringify(body)).not.toContain(leitor.id);
    await GET();
    await GET();
    expect((await GET()).status).toBe(429);
  });
});

describe("webhooks: falhas de assinatura repetidas bloqueiam o IP", () => {
  it("Brevo: 401 sem segredo e 429 depois de 20 falhas do mesmo IP; outro IP segue sendo avaliado", async () => {
    process.env.BREVO_WEBHOOK_SECRET = "segredo-de-teste-brevo-123";
    const { POST } = await import("@/app/api/webhooks/brevo/route");
    const req = (ip: string) => new Request("http://localhost/api/webhooks/brevo", { method: "POST", headers: { "x-real-ip": ip, "content-type": "application/json" }, body: "{}" });
    for (let i = 0; i < 20; i++) expect((await POST(req("9.9.9.9"))).status).toBe(401);
    expect((await POST(req("9.9.9.9"))).status).toBe(429);
    expect((await POST(req("8.8.8.8"))).status).toBe(401);
  });
});

describe("GET /auth/callback: redirecionamento só para caminhos internos", () => {
  it("next externo ou malformado cai em /app", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    for (const next of ["//evil.com", "/app//evil.com", "/app\\@evil.com", "https://evil.com", "/apple"]) {
      const res = await GET(new Request(`http://localhost/auth/callback?next=${encodeURIComponent(next)}`, { headers: { "x-real-ip": "1.1.1.1" } }));
      const loc = res.headers.get("location") ?? "";
      expect(new URL(loc).pathname.startsWith("/entrar") || new URL(loc).pathname === "/app", `${next} → ${loc}`).toBe(true);
      expect(new URL(loc).host).toBe(new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").host);
    }
  });
});

describe("SQL de auditoria da exclusão de conta", () => {
  it("o insert usado pela action roda no Postgres (antes: tipos conflitantes no mesmo parâmetro)", async () => {
    const src = (await import("node:fs")).readFileSync("src/app/app/configuracoes/account-actions.ts", "utf8");
    const sql = src.match(/"(insert into audit_logs[^"]+account\.deleted[^"]+)"/)?.[1];
    expect(sql).toBeTruthy();
    await pg.query(sql!, [dona.id, dona.id]);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where action = 'account.deleted' and actor_id = $1", [dona.id])).rows;
    expect(n).toBe(1);
  });
});

describe("flags de integração com efeito real (SEC-03)", () => {
  it("integration.meta_cloud desligada: webhook da Meta responde 503 sem enfileirar; religada volta a verificar assinatura", async () => {
    const { resetControlCache } = await import("@/server/admin/control");
    process.env.META_APP_SECRET = "teste-fake-meta-flag";
    process.env.META_WABA_PHONE_NUMBER_ID = "PN";
    process.env.META_WHATSAPP_ACCESS_TOKEN = "teste-fake-token-meta";
    process.env.META_WEBHOOK_VERIFY_TOKEN = "teste-fake-verify";
    const { POST } = await import("@/app/api/webhooks/meta/route");
    const req = () => new Request("http://localhost/api/webhooks/meta", { method: "POST", headers: { "x-real-ip": "7.7.7.7", "x-hub-signature-256": "sha256=00" }, body: "{}" });
    await pg.query("update feature_flags set enabled = false where key = 'integration.meta_cloud'");
    resetControlCache();
    const off = await POST(req());
    expect(off.status).toBe(503);
    expect((await off.json()).error).toMatch(/desativado pela administração/);
    await pg.query("update feature_flags set enabled = true where key = 'integration.meta_cloud'");
    resetControlCache();
    expect((await POST(req())).status).toBe(401); // ativa: volta a exigir assinatura válida
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from system_jobs where kind = 'whatsapp.inbound'")).rows;
    expect(n).toBe(0);
  });
});

describe("GET /api/ai/speech/[messageId] (AI-08)", () => {
  it("401 sem sessão; 503 sem Gemini; 404 de outro titular; 422 se não é resposta do assistente; WAV com o texto da resposta", async () => {
    const { vi } = await import("vitest");
    const spoken: string[] = [];
    vi.doMock("@/server/ai/speech", async (orig) => ({
      ...(await orig<typeof import("@/server/ai/speech")>()),
      getSpeechSynthesizer: () => (process.env.TTS_TEST_ON === "1"
        ? { model: "tts-teste", synthesize: async (t: string) => { spoken.push(t); return { wav: new Uint8Array([82, 73, 70, 70]), seconds: 1 }; } }
        : null),
    }));
    const { GET } = await import("@/app/api/ai/speech/[messageId]/route");
    const call = (id: string) => GET(new Request("http://localhost"), { params: Promise.resolve({ messageId: id }) } as never);
    const [{ id: conv }] = (await pg.query<{ id: string }>("insert into conversations (workspace_id, owner_id) values ($1, $2) returning id", [dona.personalWorkspaceId, dona.id])).rows;
    const [{ id: reply }] = (await pg.query<{ id: string }>("insert into messages (conversation_id, workspace_id, owner_id, role, content) values ($1, $2, $3, 'assistant', 'Seu saldo é R$ 10,00.') returning id", [conv, dona.personalWorkspaceId, dona.id])).rows;
    const [{ id: mine }] = (await pg.query<{ id: string }>("insert into messages (conversation_id, workspace_id, owner_id, role, content) values ($1, $2, $3, 'user', 'oi') returning id", [conv, dona.personalWorkspaceId, dona.id])).rows;

    state.session = null;
    expect((await call(reply)).status).toBe(401);
    state.session = session(dona, dona.personalWorkspaceId, "personal");
    expect((await call(reply)).status).toBe(503);
    process.env.TTS_TEST_ON = "1";
    expect((await call(mine)).status).toBe(422);
    state.session = session(leitor, leitor.personalWorkspaceId, "personal");
    expect((await call(reply)).status).toBe(404);
    state.session = session(dona, dona.personalWorkspaceId, "personal");
    const ok = await call(reply);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("audio/wav");
    expect(spoken).toEqual(["Seu saldo é R$ 10,00."]);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from ai_usage where operation = 'speech' and workspace_id = $1", [dona.personalWorkspaceId])).rows;
    expect(n).toBe(1);
    delete process.env.TTS_TEST_ON;
    vi.doUnmock("@/server/ai/speech");
  });
});
