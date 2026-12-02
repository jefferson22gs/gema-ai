import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { applyClientAction, getClientProfile, listClientAccounts } from "@/server/admin/clients";
import { attentionItems, executiveSummary, periodRange, ratio } from "@/server/admin/executive";
import { assertAdminPermission, hasAdminPermission } from "@/server/admin/permissions";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** V7 — Owner Control Center: papéis, ações sobre clientes, indicadores e travas da base administrativa. */
let pg: PGlite;
let db: Database;
let owner: { id: string };
let finance: { id: string };
let ana: { id: string; personalWorkspaceId: string };

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  owner = await createUser(pg, "dono@occ.test");
  finance = await createUser(pg, "fin@occ.test");
  ana = await createUser(pg, "ana@occ.test");
  await pg.query("insert into platform_admins (user_id, role) values ($1, 'super_admin'), ($2, 'finance')", [owner.id, finance.id]);
  await pg.query("update profiles set full_name = 'Ana Cliente', phone_e164 = '+5511987654321' where id = $1", [ana.id]);
});

describe("papéis administrativos", () => {
  it("permissões por papel; suspenso não tem nada", () => {
    expect(hasAdminPermission("super_admin", "active", "team.manage")).toBe(true);
    expect(hasAdminPermission("finance", "active", "billing.manage")).toBe(true);
    expect(hasAdminPermission("finance", "active", "clients.manage")).toBe(false);
    expect(hasAdminPermission("auditor", "active", "audit.read")).toBe(true);
    expect(hasAdminPermission("auditor", "active", "clients.manage")).toBe(false);
    expect(hasAdminPermission("super_admin", "suspended", "overview.read")).toBe(false);
    expect(hasAdminPermission("inexistente", "active", "overview.read")).toBe(false);
  });

  it("servidor recusa quem não tem a permissão (não basta esconder no menu)", async () => {
    await expect(assertAdminPermission(db, finance.id, "clients.manage")).rejects.toThrow(/não permite/);
    await expect(assertAdminPermission(db, ana.id, "overview.read")).rejects.toThrow(/não permite/);
    await expect(assertAdminPermission(db, owner.id, "clients.manage")).resolves.toBe("super_admin");
  });

  it("último Owner não pode ser removido, rebaixado nem suspenso", async () => {
    await expect(pg.query("delete from platform_admins where user_id = $1", [owner.id])).rejects.toThrow(/último Owner/);
    await expect(pg.query("update platform_admins set role = 'admin' where user_id = $1", [owner.id])).rejects.toThrow(/último Owner/);
    await expect(pg.query("update platform_admins set status = 'suspended' where user_id = $1", [owner.id])).rejects.toThrow(/último Owner/);
    await expect(pg.query("update platform_admins set role = 'auditor' where user_id = $1", [finance.id])).resolves.toBeTruthy();
    await pg.query("update platform_admins set role = 'finance' where user_id = $1", [finance.id]);
  });
});

describe("clientes", () => {
  it("lista com e-mail e telefone mascarados, filtros e paginação", async () => {
    const all = await listClientAccounts(db, { search: "Ana" });
    expect(all.total).toBe(1);
    expect(all.rows[0]).toMatchObject({ name: "Ana Cliente", status: "teste", whatsappLinked: false });
    expect(all.rows[0].emailMasked).not.toBe("ana@occ.test");
    expect(all.rows[0].phoneMasked).toBe("+5511 •••• 4321");
    expect((await listClientAccounts(db, { filter: "sem_whatsapp" })).total).toBeGreaterThanOrEqual(3);
    expect((await listClientAccounts(db, { filter: "suspensos" })).total).toBe(0);
    expect((await listClientAccounts(db, { pageSize: 5, page: 9 })).rows).toEqual([]);
  });

  it("ações exigem permissão e justificativa, são auditadas e não cobram", async () => {
    await expect(applyClientAction(db, finance.id, { action: "suspend", userId: ana.id, reason: "teste de permissão negada" })).rejects.toThrow(/não permite/);
    await expect(applyClientAction(db, owner.id, { action: "suspend", userId: ana.id, reason: "curto" })).rejects.toThrow(/justificativa/);

    await applyClientAction(db, owner.id, { action: "extend_trial", userId: ana.id, reason: "cliente pediu mais prazo", days: 7 });
    await applyClientAction(db, owner.id, { action: "grant_comp", userId: ana.id, reason: "parceiro de lançamento", days: 30 });
    expect((await listClientAccounts(db, { filter: "cortesia" })).total).toBe(1);
    await applyClientAction(db, owner.id, { action: "suspend", userId: ana.id, reason: "suspeita de uso abusivo" });
    await expect(applyClientAction(db, owner.id, { action: "suspend", userId: ana.id, reason: "suspeita de uso abusivo" })).rejects.toThrow(/já está suspensa/);

    const [{ ok }] = (await pg.query<{ ok: boolean }>("select app.entitled($1, 'whatsapp') as ok", [ana.personalWorkspaceId])).rows;
    expect(ok).toBe(false);
    await applyClientAction(db, owner.id, { action: "reactivate", userId: ana.id, reason: "situação esclarecida" });
    const [{ ok: ok2 }] = (await pg.query<{ ok: boolean }>("select app.entitled($1, 'whatsapp') as ok", [ana.personalWorkspaceId])).rows;
    expect(ok2).toBe(true);

    const p = await getClientProfile(db, ana.id);
    expect(p.adminAudit.map((a) => a.action)).toEqual(expect.arrayContaining([
      "admin.client.extend_trial", "admin.client.grant_comp", "admin.client.suspend", "admin.client.reactivate",
    ]));
    expect(p.adminAudit.every((a) => a.reason && a.reason.length >= 10)).toBe(true);
    const pays = (await pg.query<{ n: number }>("select count(*)::int n from payment_operations")).rows[0].n;
    expect(pays).toBe(0);
  });

  it("titular não consegue retirar a própria suspensão", async () => {
    await applyClientAction(db, owner.id, { action: "suspend", userId: ana.id, reason: "verificação de segurança" });
    await expect(db.asUser(ana.id, (q) => q.query("update workspaces set admin_suspended_at = null where id = $1", [ana.personalWorkspaceId]))).rejects.toThrow(/administração/);
    await applyClientAction(db, owner.id, { action: "reactivate", userId: ana.id, reason: "verificação concluída" });
  });

  it("perfil não expõe conteúdo privado", async () => {
    const conv = (await pg.query<{ id: string }>("insert into conversations (workspace_id, owner_id, channel) values ($1, $2, 'whatsapp') returning id", [ana.personalWorkspaceId, ana.id])).rows[0].id;
    await pg.query("insert into messages (conversation_id, workspace_id, owner_id, role, content) values ($1, $2, $3, 'user', 'segredo-privado-occ1')", [conv, ana.personalWorkspaceId, ana.id]);
    const p = await getClientProfile(db, ana.id);
    expect(p.usage.whatsappMessages30d).toBe(1);
    expect(JSON.stringify(p)).not.toContain("segredo-privado-occ1");
    expect(JSON.stringify(p)).not.toContain("987654321");
  });
});

describe("indicadores e central de atenção", () => {
  it("razão sem base é null (sem dados), não zero", () => {
    expect(ratio(1, 0)).toBeNull();
    expect(ratio(1, 4)).toBe(25);
    expect(periodRange("mes_anterior", new Date("2026-12-15T10:00:00Z")).from.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("resumo usa dados reais e distingue usuários, workspaces e assinantes", async () => {
    const s = await executiveSummary(db, "30d");
    expect(s.usersTotal).toBe(3);
    expect(s.workspacesTotal).toBe(3);
    expect(s.activeSubscribers).toBe(0);
    expect(s.mrrCents).toBe(0);
    expect(s.trialing).toBe(3);
    expect(s.conversionPct).toBe(0);
    expect(s.monthly).toHaveLength(12);
  });

  it("rejeição de webhook isolada não vira alerta; dead-letter vira; estado tratado some", async () => {
    await pg.query("insert into provider_webhook_events (provider, provider_event_id, signature_valid, status, payload) values ('pluggy', 'x1', false, 'rejected', '{}')");
    expect((await attentionItems(db)).some((a) => a.key === "webhooks.rejected")).toBe(false);
    await pg.query("insert into system_jobs (kind, payload, status, attempts, last_error) values ('whatsapp.reply', '{}', 'dead', 4, 'timeout')");
    const items = await attentionItems(db);
    expect(items.find((a) => a.key === "jobs.dead")).toMatchObject({ severity: "critical", status: "open" });
    await pg.query("insert into admin_alert_states (alert_key, status, updated_by) values ('jobs.dead', 'resolved', $1)", [owner.id]);
    expect((await attentionItems(db)).some((a) => a.key === "jobs.dead")).toBe(false);
  });
});

describe("travas da base", () => {
  it("auditoria é somente inclusão", async () => {
    await expect(pg.query("update audit_logs set action = 'adulterado'")).rejects.toThrow(/não pode ser alterada/);
    await expect(pg.query("delete from audit_logs")).rejects.toThrow(/não pode ser apagada/);
  });

  it("tabelas administrativas sem acesso do cliente", async () => {
    for (const t of ["admin_preferences", "admin_alert_states", "admin_cost_entries", "plan_price_versions", "site_content_versions", "affiliates", "referrals", "signup_attributions"]) {
      await expect(db.asUser(ana.id, (q) => q.query(`select * from ${t} limit 1`)), t).rejects.toThrow(/permission denied/);
    }
  });

  it("histórico de preço registra o valor vigente do plano único", async () => {
    const [v] = (await pg.query<{ plan_id: string; price_cents: number; applies_to: string }>("select plan_id, price_cents, applies_to from plan_price_versions")).rows;
    expect(v).toEqual({ plan_id: "complete", price_cents: 2190, applies_to: "new_only" });
  });
});
