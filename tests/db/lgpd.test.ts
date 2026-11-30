import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { EXPORT_EXCLUDED, buildAccountExport, exportableTables } from "@/server/services/account-export";
import { addMemory } from "@/server/services/memories";
import { createAccount as createCrmAccount } from "@/server/services/crm";
import { createTitle } from "@/server/services/business-finance";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let dona: { id: string; personalWorkspaceId: string };
let colab: { id: string; personalWorkspaceId: string };
let empresa: string;
const ctx = (userId: string, workspaceId: string) => ({ userId, workspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-11-30T12:00:00Z"), channel: "dashboard" as const });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  dona = await createUser(pg, "dona@lgpd.test");
  colab = await createUser(pg, "colab@lgpd.test");
  empresa = await asUser(pg, dona.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Empresa', 'business') as id")).rows[0].id);
  const inv = await db.asUser(dona.id, (q) => createInvitation(q, { workspaceId: empresa, invitedBy: dona.id, email: "colab@lgpd.test", role: "manager" }));
  await db.asUser(colab.id, (q) => acceptInvitation(q, inv.token));
});

describe("portabilidade completa (SEC-02)", () => {
  it("toda tabela com dono do titular é exportada ou tem exclusão justificada", async () => {
    const tables = (await db.asService((q) => exportableTables(q))).map((t) => t.table);
    // Amostra de áreas que a exportação antiga omitia.
    for (const t of ["habits", "habit_logs", "shopping_lists", "ai_memories", "assets", "goals", "credit_cards", "bank_connections", "insights", "trips", "automation_rules", "ai_usage", "push_subscriptions", "consent_records"]) {
      expect(tables, t).toContain(t);
    }
    for (const reason of Object.values(EXPORT_EXCLUDED)) expect(reason.length).toBeGreaterThan(10);
    // HML-02 #8: tabelas só com autoria (sem owner_id/user_id) também são do titular.
    const byTable = Object.fromEntries((await db.asService((q) => exportableTables(q))).map((t) => [t.table, t.column]));
    expect(byTable).toMatchObject({ ai_tool_executions: "actor_id", conversation_notes: "author_id", task_comments: "author_id" });
    expect(byTable.ai_memories).toBe("owner_id");
    expect(byTable).not.toHaveProperty("audit_logs");
  });

  it("exporta só dados do titular, sem segredos", async () => {
    await db.asUser(colab.id, (q) => addMemory({ q, ctx: ctx(colab.id, colab.personalWorkspaceId) }, { content: "Prefiro reuniões à tarde", category: "preference" }));
    await asUser(pg, dona.id, (tx) => tx.query("insert into transactions (workspace_id, owner_id, kind, description, amount_cents, occurred_on) values ($1, $2, 'expense', 'Da dona', 100, current_date)", [dona.personalWorkspaceId, dona.id]));
    await pg.query("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/x', 'chave-p256-xyz', 'auth-zq9-unico')", [colab.id]);

    const out = await db.asService((q) => buildAccountExport(q, colab.id));
    const json = JSON.stringify(out);
    expect(out.tables.ai_memories).toHaveLength(1);
    expect(json).not.toContain("Da dona");
    expect(json).not.toContain("auth-zq9-unico");
    expect(json).not.toContain("chave-p256-xyz");
    expect(json).not.toMatch(/"(token_hash|code_hash|p256dh)"/);
    expect(out.profile).toMatchObject({ id: colab.id });
  });

  it("revisão HML-02 #8: ação da IA do titular entra, mas o resultado com dados de outros membros não", async () => {
    await pg.query(
      `insert into ai_tool_executions (workspace_id, actor_id, tool_name, arguments, status, result, idempotency_key)
       values ($1, $2, 'list_transactions', '{"month": "2026-11"}', 'succeeded', '{"data": [{"description": "Lançamento-da-dona-zq7"}]}', 'exp-ai-1')`,
      [colab.personalWorkspaceId, colab.id],
    );
    const out = await db.asService((q) => buildAccountExport(q, colab.id));
    const rows = out.tables.ai_tool_executions as Record<string, unknown>[];
    expect(rows.some((r) => r.tool_name === "list_transactions")).toBe(true);
    expect(rows.every((r) => !("result" in r))).toBe(true);
    expect(JSON.stringify(out)).not.toContain("Lançamento-da-dona-zq7");
  });
});

describe("exclusão de colaborador não apaga dados da equipe (SEC-02)", () => {
  it("cliente e título criados pelo colaborador permanecem no workspace com autoria nula; dados pessoais dele somem", async () => {
    const c = ctx(colab.id, empresa);
    const acc = await db.asUser(colab.id, (q) => createCrmAccount({ q, ctx: c }, { name: "Cliente da equipe" }));
    const title = await db.asUser(colab.id, (q) => createTitle({ q, ctx: c }, { kind: "receivable", description: "Venda da equipe", amountCents: 10_000, competenceDate: "2026-11-30", dueDate: "2026-12-10" }));
    await pg.query("delete from auth.users where id = $1", [colab.id]);

    const kept = await pg.query<{ created_by: string | null }>("select created_by from crm_accounts where id = $1", [acc]);
    expect(kept.rows).toEqual([{ created_by: null }]);
    expect((await pg.query("select 1 from biz_titles where id = $1", [title.id])).rows).toHaveLength(1);
    const personal = await pg.query<{ n: number }>("select ((select count(*) from ai_memories where owner_id = $1) + (select count(*) from push_subscriptions where user_id = $1))::int as n", [colab.id]);
    expect(personal.rows[0].n).toBe(0);
  });
});

describe("consentimentos e retenção (SEC-02)", () => {
  it("concessão e revogação registradas só quando mudam, com versão", async () => {
    const u = await createUser(pg, "consent@lgpd.test");
    const { recordConsentChange, currentConsents } = await import("@/server/services/consent");
    expect(await db.asUser(u.id, (q) => recordConsentChange(q, u.id, "ai_memory", false))).toBe(false); // nunca concedeu
    expect(await db.asUser(u.id, (q) => recordConsentChange(q, u.id, "ai_memory", true))).toBe(true);
    expect(await db.asUser(u.id, (q) => recordConsentChange(q, u.id, "ai_memory", true))).toBe(false); // sem duplicar
    expect(await db.asUser(u.id, (q) => recordConsentChange(q, u.id, "ai_memory", false))).toBe(true);
    const cur = await db.asUser(u.id, (q) => currentConsents(q, u.id));
    expect(cur.ai_memory).toMatchObject({ granted: false, version: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from consent_records where user_id = $1 and consent_type = 'ai_memory'", [u.id])).rows;
    expect(n).toBe(2);
  });

  it("expurgo respeita o prazo do workspace e a retenção legal de documentos; flag nasce desligada", async () => {
    const { purgeByRetention } = await import("@/server/services/consent");
    const u = await createUser(pg, "ret@lgpd.test");
    const ws = u.personalWorkspaceId;
    await pg.query("update workspaces set ai_retention_days = 30 where id = $1", [ws]);
    const [{ id: conv }] = (await pg.query<{ id: string }>("insert into conversations (workspace_id, owner_id) values ($1, $2) returning id", [ws, u.id])).rows;
    await pg.query(
      `insert into messages (conversation_id, workspace_id, owner_id, role, content, created_at) values
       ($1, $2, $3, 'user', 'antiga', now() - interval '40 days'), ($1, $2, $3, 'user', 'recente', now() - interval '5 days')`,
      [conv, ws, u.id],
    );
    await pg.query(
      `insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind, deleted_at, retention_until) values
       ($1, $2, $3, 'apagado.pdf', 'application/pdf', 1, 'other', now() - interval '40 days', null),
       ($1, $2, $4, 'fiscal.pdf', 'application/pdf', 1, 'other', now() - interval '40 days', current_date + 365)`,
      [ws, u.id, `${ws}/${u.id}/1`, `${ws}/${u.id}/2`],
    );
    await pg.query("insert into rate_limits (bucket, window_start, count) values ('ip:1.2.3.4', now() - interval '3 days', 1)");

    const r = await purgeByRetention(db);
    expect(r.aiMessages).toBeGreaterThanOrEqual(1);
    expect((await pg.query("select content from messages where conversation_id = $1", [conv])).rows).toEqual([{ content: "recente" }]);
    expect((await pg.query<{ file_name: string }>("select file_name from documents where workspace_id = $1", [ws])).rows.map((d) => d.file_name)).toEqual(["fiscal.pdf"]);
    expect((await pg.query("select 1 from rate_limits where bucket = 'ip:1.2.3.4'")).rows).toEqual([]);
    expect((await pg.query("select enabled from feature_flags where key = 'lgpd.retention_purge'")).rows).toEqual([{ enabled: false }]);
  });
});
