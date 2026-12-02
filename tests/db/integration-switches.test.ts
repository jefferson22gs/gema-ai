import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/db/types";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/**
 * Super Admin: liga/desliga de integrações e configurações da plataforma com efeito REAL (sem deploy).
 * O módulo `@/lib/db` é trocado por um Proxy para o PGlite, como nos testes de route handlers.
 */
const state = vi.hoisted(() => ({ db: null as unknown as Database }));
vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, p) => (state.db as unknown as Record<string | symbol, unknown>)[p] }),
  isDatabaseConfigured: () => true,
}));

let pg: PGlite;
let owner: { id: string };
let tech: { id: string };

beforeAll(async () => {
  pg = await createTestDb();
  state.db = pgliteDatabase(pg);
  owner = await createUser(pg, "dono@sw.test");
  tech = await createUser(pg, "tec@sw.test");
  await pg.query("insert into platform_admins (user_id, role) values ($1, 'super_admin'), ($2, 'technical')", [owner.id, tech.id]);
});

const ENV_KEYS = ["WHATSAPP_PRIMARY_PROVIDER", "EVOLUTION_API_URL", "EVOLUTION_INSTANCE", "EVOLUTION_INSTANCE_TOKEN", "EVOLUTION_WEBHOOK_SECRET",
  "WHAILEYS_API_URL", "WHAILEYS_INSTANCE", "WHAILEYS_TOKEN", "WHAILEYS_WEBHOOK_SECRET", "RESEND_API_KEY", "BREVO_API_KEY"];
afterEach(async () => {
  for (const k of ENV_KEYS) delete process.env[k];
  const { resetControlCache } = await import("@/server/admin/control");
  const { resetSettingsCache } = await import("@/server/admin/settings");
  resetControlCache();
  resetSettingsCache();
});

describe("liga/desliga de integrações", () => {
  it("as novas chaves nascem ligadas (nada muda até o administrador decidir)", async () => {
    const { rows } = await pg.query<{ key: string; enabled: boolean }>("select key, enabled from feature_flags where key in ('integration.gemini','integration.resend','integration.brevo','integration.asaas','integration.mercadopago') order by key");
    expect(rows).toEqual([
      { key: "integration.asaas", enabled: true }, { key: "integration.brevo", enabled: true }, { key: "integration.gemini", enabled: true },
      { key: "integration.mercadopago", enabled: true }, { key: "integration.resend", enabled: true },
    ]);
  });

  it("Gemini desligado: o modelo deixa de ser usado; religado, volta", async () => {
    const { gatedModel } = await import("@/server/admin/switches");
    const { setFlag, resetControlCache } = await import("@/server/admin/control");
    const model = { name: "fake", generate: async () => ({ text: "", functionCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" }) };
    expect(await gatedModel(model)).toBe(model);
    await setFlag(state.db, owner.id, "integration.gemini", false);
    resetControlCache();
    expect(await gatedModel(model)).toBeNull();
    await setFlag(state.db, owner.id, "integration.gemini", true);
    resetControlCache();
    expect(await gatedModel(model)).toBe(model);
  });

  it("e-mail: provedor desligado sai da lista; principal escolhido no painel vem primeiro", async () => {
    Object.assign(process.env, { RESEND_API_KEY: "re_teste", BREVO_API_KEY: "xkeysib-teste" });
    const { activeEmailProviders } = await import("@/server/email");
    const { setFlag, resetControlCache } = await import("@/server/admin/control");
    const { setPlatformSetting, resetSettingsCache } = await import("@/server/admin/settings");
    expect((await activeEmailProviders()).map((p) => p.name)).toEqual(["resend", "brevo"]);
    await setPlatformSetting(state.db, owner.id, "email.primary_provider", "brevo");
    resetSettingsCache();
    expect((await activeEmailProviders()).map((p) => p.name)).toEqual(["brevo", "resend"]);
    await setFlag(state.db, owner.id, "integration.brevo", false);
    resetControlCache();
    expect((await activeEmailProviders()).map((p) => p.name)).toEqual(["resend"]);
    await setFlag(state.db, owner.id, "integration.brevo", true);
    await setPlatformSetting(state.db, owner.id, "email.primary_provider", "resend");
  });
});

describe("motor do WhatsApp escolhido no painel", () => {
  const configureBoth = () => Object.assign(process.env, {
    EVOLUTION_API_URL: "https://evo.test", EVOLUTION_INSTANCE: "i", EVOLUTION_INSTANCE_TOKEN: "t", EVOLUTION_WEBHOOK_SECRET: "s",
    WHAILEYS_API_URL: "https://wh.test", WHAILEYS_INSTANCE: "i", WHAILEYS_TOKEN: "t", WHAILEYS_WEBHOOK_SECRET: "s",
  });

  it("painel vence o ambiente; troca vale sem deploy; 'auto' volta à ordem legada", async () => {
    configureBoth();
    process.env.WHATSAPP_PRIMARY_PROVIDER = "evolution";
    const { primaryWhatsAppFresh } = await import("@/server/runtime");
    const { setPlatformSetting, resetSettingsCache } = await import("@/server/admin/settings");
    const { acceptsInbound } = await import("@/server/messaging/routing");
    expect((await primaryWhatsAppFresh())?.name).toBe("evolution");
    await setPlatformSetting(state.db, owner.id, "whatsapp.primary_provider", "baileys_whaileys");
    resetSettingsCache();
    const { setFlag } = await import('@/server/admin/control');
    await setFlag(state.db, owner.id, 'integration.baileys_whaileys', false);
    expect(await primaryWhatsAppFresh()).toBeNull();
    await setFlag(state.db, owner.id, 'integration.baileys_whaileys', true);
    expect((await primaryWhatsAppFresh())?.name).toBe("baileys_whaileys");
    expect(acceptsInbound("evolution")).toBe(false);
    expect(acceptsInbound("baileys_whaileys")).toBe(true);
    await setPlatformSetting(state.db, owner.id, "whatsapp.primary_provider", "auto");
    resetSettingsCache();
    expect((await primaryWhatsAppFresh())?.name).toBe("baileys_whaileys"); // ordem legada: Meta › Whaileys › Evolution
    expect(acceptsInbound("evolution")).toBe(false); // automático não recebe duas vezes pelo mesmo chip
  });
});

describe("configurações da plataforma", () => {
  it("só Owner altera; valores fora da lista e formatos inválidos são recusados; tudo auditado", async () => {
    const { setPlatformSetting } = await import("@/server/admin/settings");
    await expect(setPlatformSetting(state.db, tech.id, "whatsapp.primary_provider", "evolution")).rejects.toThrow(/não permite/);
    await expect(setPlatformSetting(state.db, owner.id, "whatsapp.primary_provider", "telegram")).rejects.toThrow(/não permitido/);
    await expect(setPlatformSetting(state.db, owner.id, "chave.secreta", "x")).rejects.toThrow(/desconhecida/);
    await expect(setPlatformSetting(state.db, owner.id, "whatsapp.public_number", "abc")).rejects.toThrow(/Formato/);
    expect(await setPlatformSetting(state.db, owner.id, "whatsapp.public_number", "+55 (11) 99999-8888")).toBe("+5511999998888");
    const { rows } = await pg.query<{ n: number }>("select count(*)::int n from audit_logs where action = 'admin.setting.changed'");
    expect(rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("tabela de configurações sem acesso de cliente", async () => {
    const u = await createUser(pg, "cliente@sw.test");
    await expect(state.db.asUser(u.id, (q) => q.query("select * from platform_settings"))).rejects.toThrow(/permission denied/);
  });
});
