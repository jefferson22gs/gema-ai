import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { adminRevokeChannel, linkedClients, maskPhone, whatsappOverview, whatsappSecurityEvents } from "@/server/admin/whatsapp-central";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** V5 §4: central do número único no Super Admin — só agregados, telefones mascarados, revogação auditada. */
let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let admin: { id: string };
let channelId: string;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@central.test");
  admin = await createUser(pg, "admin@central.test");
  await pg.query("insert into platform_admins (user_id, role) values ($1, 'super_admin')", [admin.id]);
  await pg.query("update profiles set full_name = 'Ana Teste' where id = $1", [ana.id]);
  channelId = (await pg.query<{ id: string }>(
    "insert into channel_accounts (workspace_id, user_id, provider, address, status, verified_at, last_inbound_at) values ($1, $2, 'baileys_whaileys', '+5511987654321', 'verified', now(), now()) returning id",
    [ana.personalWorkspaceId, ana.id],
  )).rows[0].id;
  const conv = (await pg.query<{ id: string }>("insert into conversations (workspace_id, owner_id, channel) values ($1, $2, 'whatsapp') returning id", [ana.personalWorkspaceId, ana.id])).rows[0].id;
  await pg.query(
    "insert into messages (conversation_id, workspace_id, owner_id, role, content) values ($1, $2, $3, 'user', 'segredo-privado-zq1'), ($1, $2, $3, 'assistant', 'resposta-privada-zq2')",
    [conv, ana.personalWorkspaceId, ana.id],
  );
  await pg.query("insert into channel_link_attempts (provider, address, success) values ('baileys_whaileys', '+5511900001111', false)");
});

describe("central de WhatsApp (Super Admin)", () => {
  it("visão geral conta vínculos, mensagens e fila sem expor conteúdo", async () => {
    const o = await whatsappOverview(db, ["baileys_whaileys"]);
    expect(o).toMatchObject({ linked: 1, active7d: 1, inbound24h: 1, outbound24h: 1 });
    expect(JSON.stringify(o)).not.toMatch(/segredo-privado|resposta-privada/);
  });

  it("clientes vinculados: telefone mascarado, sem conteúdo de conversa", async () => {
    const list = await linkedClients(db);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Ana Teste", phoneMasked: "+5511 •••• 4321", status: "verified" });
    expect(JSON.stringify(list)).not.toContain("987654321");
    expect(JSON.stringify(list)).not.toMatch(/segredo-privado/);
    expect(await linkedClients(db, { search: "4321" })).toHaveLength(1);
    expect(await linkedClients(db, { search: "zzz" })).toHaveLength(0);
  });

  it("eventos de segurança mascaram telefone", async () => {
    const ev = await whatsappSecurityEvents(db);
    expect(ev.linkAttempts[0]).toMatchObject({ phoneMasked: "+5511 •••• 1111", success: false });
    expect(JSON.stringify(ev)).not.toContain("900001111");
  });

  it("perfil support não revoga vínculo (só super_admin)", async () => {
    const support = await createUser(pg, "suporte@central.test");
    await pg.query("insert into platform_admins (user_id, role) values ($1, 'support')", [support.id]);
    await expect(adminRevokeChannel(db, support.id, channelId, "tentativa do suporte")).rejects.toThrow(/super administrador/);
    const [row] = (await pg.query<{ status: string }>("select status from channel_accounts where id = $1", [channelId])).rows;
    expect(row.status).toBe("verified");
  });

  it("revogação exige motivo, é auditada e o número deixa de valer", async () => {
    await expect(adminRevokeChannel(db, admin.id, channelId, "x")).rejects.toThrow(/motivo/);
    expect(await adminRevokeChannel(db, admin.id, channelId, "número perdido, pedido via suporte")).toBe(true);
    expect(await adminRevokeChannel(db, admin.id, channelId, "repetida de novo")).toBe(false);
    const [row] = (await pg.query<{ status: string }>("select status from channel_accounts where id = $1", [channelId])).rows;
    expect(row.status).toBe("revoked");
    const audit = (await pg.query<{ actor_id: string }>("select actor_id from audit_logs where action = 'whatsapp.revoked_by_admin'")).rows;
    expect(audit).toEqual([{ actor_id: admin.id }]);
  });

  it("maskPhone não vaza dígitos do meio", () => {
    expect(maskPhone("+5521999998888")).toBe("+5521 •••• 8888");
    expect(maskPhone("123")).toBe("••••");
  });
});
