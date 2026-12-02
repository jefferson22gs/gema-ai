import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { listRules, runRule, saveRule, validateRule } from "@/server/admin/automations";
import { addCostEntry, saasFinance } from "@/server/admin/finance";
import { affiliatesView, convertReferrals, countSiteEvent, decidePayout, funnel, recordSignupAttribution, saveAffiliate } from "@/server/admin/growth";
import { applyDuePriceVersions, getCase, listAdmins, removeAdmin, schedulePriceChange, setAdminMfaPolicy, updateCase, upsertAdmin } from "@/server/admin/operations";
import { runPlayground } from "@/server/admin/playground";
import { getAdminPrefs, markWelcomeSeen, saveTourProgress, setLessonDone } from "@/server/admin/preferences";
import { readinessChecklist } from "@/server/admin/readiness";
import { DEFAULT_SITE_CONTENT, publishedSiteContent, publishSiteVersion, saveSiteDraft } from "@/server/admin/site-content";
import type { AiModel } from "@/server/ai/model";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** V7 — módulos do Owner Control Center: cada operação valida papel no servidor e é auditada. */
let pg: PGlite;
let db: Database;
let owner: { id: string };
let mkt: { id: string };
let fin: { id: string };
let ana: { id: string; personalWorkspaceId: string };
const audit = async (action: string) => (await pg.query<{ n: number }>("select count(*)::int n from audit_logs where action = $1", [action])).rows[0].n;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  owner = await createUser(pg, "dono@mod.test");
  mkt = await createUser(pg, "mkt@mod.test");
  fin = await createUser(pg, "fin@mod.test");
  ana = await createUser(pg, "ana@mod.test");
  await pg.query("update profiles set email = 'dono@mod.test' where id = $1", [owner.id]);
  await pg.query("update profiles set email = 'mkt@mod.test' where id = $1", [mkt.id]);
  await pg.query("update profiles set email = 'fin@mod.test' where id = $1", [fin.id]);
  await pg.query("update profiles set email = 'ana@mod.test' where id = $1", [ana.id]);
  await pg.query("insert into platform_admins (user_id, role) values ($1, 'super_admin'), ($2, 'marketing'), ($3, 'finance')", [owner.id, mkt.id, fin.id]);
});

describe("preço versionado", () => {
  it("só billing.manage; vigência imediata muda só o preço de novas assinaturas", async () => {
    await expect(schedulePriceChange(db, mkt.id, { planId: "complete", priceCents: 2490, effectiveFrom: new Date(), note: "teste de permissão" })).rejects.toThrow(/não permite/);
    await expect(schedulePriceChange(db, fin.id, { planId: "complete", priceCents: 2490, effectiveFrom: new Date(), note: "curto" })).rejects.toThrow(/motivo/);
    await expect(schedulePriceChange(db, fin.id, { planId: "complete", priceCents: 2490, effectiveFrom: new Date(Date.now() - 86_400_000), note: "vigência no passado" })).rejects.toThrow(/passado/);
    const before = (await pg.query<{ n: number }>("select count(*)::int n from subscriptions where plan_id = 'complete'")).rows[0].n;
    await schedulePriceChange(db, fin.id, { planId: "complete", priceCents: 2490, effectiveFrom: new Date(), note: "reajuste de teste imediato" });
    expect((await pg.query<{ p: number }>("select price_cents::int p from plans where id = 'complete'")).rows[0].p).toBe(2490);
    expect((await pg.query<{ n: number }>("select count(*)::int n from subscriptions where plan_id = 'complete'")).rows[0].n).toBe(before);
    expect(await audit("admin.plan.price_scheduled")).toBe(1);
  });

  it("vigência futura só entra quando o cron aplicar", async () => {
    const future = new Date(Date.now() + 3 * 86_400_000);
    await schedulePriceChange(db, fin.id, { planId: "complete", priceCents: 2690, effectiveFrom: future, note: "reajuste agendado futuro" });
    expect((await pg.query<{ p: number }>("select price_cents::int p from plans where id = 'complete'")).rows[0].p).toBe(2490);
    expect(await applyDuePriceVersions(db, new Date())).toBe(0);
    expect(await applyDuePriceVersions(db, new Date(future.getTime() + 1000))).toBe(1);
    expect(await applyDuePriceVersions(db, new Date(future.getTime() + 2000))).toBe(0);
    expect((await pg.query<{ p: number }>("select price_cents::int p from plans where id = 'complete'")).rows[0].p).toBe(2690);
    await pg.query("update plans set price_cents = 2190 where id = 'complete'");
    await pg.query("delete from plan_price_versions where note like '%teste%' or note like '%futuro%'");
  });
});

describe("equipe administrativa", () => {
  it("só Owner gerencia; exige conta existente; Owner único não se rebaixa", async () => {
    await expect(upsertAdmin(db, fin.id, { email: "ana@mod.test", role: "support", status: "active" })).rejects.toThrow(/não permite/);
    await expect(upsertAdmin(db, owner.id, { email: "ninguem@mod.test", role: "support", status: "active" })).rejects.toThrow(/cadastrar/);
    await upsertAdmin(db, owner.id, { email: "ana@mod.test", role: "support", status: "active" });
    expect((await listAdmins(db)).find((a) => a.user_id === ana.id)?.role).toBe("support");
    await expect(upsertAdmin(db, owner.id, { email: "dono@mod.test", role: "admin", status: "active" })).rejects.toThrow(/único Owner/);
    await expect(removeAdmin(db, owner.id, owner.id)).rejects.toThrow(/próprio acesso/);
    await removeAdmin(db, owner.id, ana.id);
    expect((await listAdmins(db)).some((a) => a.user_id === ana.id)).toBe(false);
    expect(await audit("admin.team.removed")).toBe(1);
  });

  it("política de 2 fatores não liga sem o Owner ter o próprio fator", async () => {
    await expect(setAdminMfaPolicy(db, owner.id, true, false)).rejects.toThrow(/Cadastre/);
    await setAdminMfaPolicy(db, owner.id, true, true);
    expect((await pg.query<{ e: boolean }>("select enabled e from feature_flags where key = 'admin.require_mfa'")).rows[0].e).toBe(true);
    await setAdminMfaPolicy(db, owner.id, false, true);
  });
});

describe("suporte", () => {
  it("atualiza status, prioridade, responsável e notas internas com auditoria", async () => {
    const id = (await pg.query<{ id: string }>("insert into support_cases (workspace_id, opened_by, subject, body) values ($1, $2, 'Não recebo e-mail', 'detalhes') returning id", [ana.personalWorkspaceId, ana.id])).rows[0].id;
    await expect(updateCase(db, mkt.id, { id, status: "in_progress" })).rejects.toThrow(/não permite/);
    await expect(updateCase(db, owner.id, { id, status: "voando" })).rejects.toThrow(/inválido/);
    await updateCase(db, owner.id, { id, status: "waiting_customer", priority: "high", assignToMe: true, note: "pedi print da caixa de entrada" });
    const c = await getCase(db, id);
    expect(c).toMatchObject({ status: "waiting_customer", priority: "high", assignee_id: owner.id });
    expect(c.notes.map((n) => n.body)).toEqual(["pedi print da caixa de entrada"]);
    await expect(db.asUser(ana.id, (q) => q.query("select * from support_case_notes"))).rejects.toThrow(/permission denied/);
  }, 20_000);
});

describe("CMS da landing page", () => {
  it("rejeita HTML/script e URL insegura; só content.manage publica; restaura versão", async () => {
    const bad = { ...DEFAULT_SITE_CONTENT, hero: { ...DEFAULT_SITE_CONTENT.hero, headline: "<script>alert(1)</script> headline" } };
    await expect(saveSiteDraft(db, mkt.id, bad, "")).rejects.toThrow(/sem < ou >/);
    await expect(saveSiteDraft(db, mkt.id, { ...DEFAULT_SITE_CONTENT, banner: { enabled: true, text: "Aviso", href: "javascript:alert(1)" } }, "")).rejects.toThrow(/https/);
    await expect(saveSiteDraft(db, mkt.id, { ...DEFAULT_SITE_CONTENT, sections: DEFAULT_SITE_CONTENT.sections.map((s) => ({ ...s, visible: s.id !== "hero" })) }, "")).rejects.toThrow(/abertura/);
    await expect(saveSiteDraft(db, fin.id, DEFAULT_SITE_CONTENT, "")).rejects.toThrow(/não permite/);

    expect((await publishedSiteContent(db)).version).toBeNull();
    const v1 = await saveSiteDraft(db, mkt.id, { ...DEFAULT_SITE_CONTENT, hero: { ...DEFAULT_SITE_CONTENT.hero, headline: "Primeira versão publicada." } }, "v1");
    await publishSiteVersion(db, mkt.id, v1);
    const v2 = await saveSiteDraft(db, mkt.id, { ...DEFAULT_SITE_CONTENT, hero: { ...DEFAULT_SITE_CONTENT.hero, headline: "Segunda versão publicada." } }, "v2");
    await publishSiteVersion(db, mkt.id, v2);
    expect((await publishedSiteContent(db)).content.hero.headline).toBe("Segunda versão publicada.");
    await publishSiteVersion(db, mkt.id, v1);
    expect((await publishedSiteContent(db))).toMatchObject({ version: v1, content: { hero: { headline: "Primeira versão publicada." } } });
    expect((await pg.query<{ n: number }>("select count(*)::int n from site_content_versions where status = 'published'")).rows[0].n).toBe(1);
  });
});

describe("crescimento", () => {
  it("funil anônimo: sem medição = sem dados; com eventos, conta", async () => {
    expect((await funnel(db)).find((x) => x.step === "Visitas")?.n).toBeNull();
    await db.asService(async (q) => { await countSiteEvent(q, "page_view", "/?utm=x"); await countSiteEvent(q, "page_view", "/"); });
    expect((await funnel(db)).find((x) => x.step === "Visitas")?.n).toBe(2);
    const [{ cols }] = (await pg.query<{ cols: string }>("select string_agg(column_name, ',') cols from information_schema.columns where table_name = 'site_event_counts'")).rows;
    expect(cols).not.toMatch(/ip|user|session|cookie/);
  });

  it("afiliado: autoindicação barrada, comissão só pendente de aprovação manual", async () => {
    await saveAffiliate(db, mkt.id, { name: "Parceiro", email: "parceiro@mod.test", code: "parc10", commissionPct: 20 });
    await expect(saveAffiliate(db, mkt.id, { name: "Dup", email: "", code: "PARC10", commissionPct: 10 })).rejects.toThrow(/Já existe/);
    const self = await createUser(pg, "parceiro@mod.test");
    await pg.query("update profiles set email = 'parceiro@mod.test' where id = $1", [self.id]);
    await db.asService((q) => recordSignupAttribution(q, self.id, { ref: "PARC10" }));
    await db.asService((q) => recordSignupAttribution(q, ana.id, { ref: "PARC10", utm_source: "instagram", landing: "/" }));
    expect((await pg.query<{ n: number }>("select count(*)::int n from referrals")).rows[0].n).toBe(1);
    await pg.query("insert into payment_operations (workspace_id, kind, plan_id, amount_cents, method, due_date, customer_name, status) values ($1, 'subscription', 'complete', 2190, 'PIX', current_date, 'Ana', 'paid')", [ana.personalWorkspaceId]);
    await db.asService((q) => convertReferrals(q));
    const v = await affiliatesView(db);
    expect(v.pending[0]).toMatchObject({ commission_cents: 438 });
    await expect(decidePayout(db, mkt.id, v.pending[0].id, true)).rejects.toThrow(/não permite/);
    await decidePayout(db, fin.id, v.pending[0].id, true);
    expect((await pg.query<{ s: string }>("select payout_status s from referrals")).rows[0].s).toBe("approved");
    await expect(decidePayout(db, fin.id, v.pending[0].id, true)).rejects.toThrow(/não está pendente/);
  });
});

describe("financeiro do negócio", () => {
  it("custo em US$ exige câmbio identificado; faturado substitui estimado; métricas sem base = null", async () => {
    await expect(addCostEntry(db, fin.id, { month: "2026-12", provider: "Gemini", nature: "billed", amountCents: 1000, currency: "USD" })).rejects.toThrow(/cotação/);
    await expect(addCostEntry(db, mkt.id, { month: "2026-12", provider: "Vercel", nature: "billed", amountCents: 10000, currency: "BRL" })).rejects.toThrow(/não permite/);
    await addCostEntry(db, fin.id, { month: "2026-12", provider: "Gemini", nature: "billed", amountCents: 1000, currency: "USD", fxRateCents: 545, fxSource: "PTAX", fxDate: "2026-12-01" });
    await addCostEntry(db, fin.id, { month: "2026-12", provider: "Vercel", nature: "billed", amountCents: 10000, currency: "BRL" });
    const f = await saasFinance(db, new Date("2026-12-15T12:00:00Z"));
    expect(f.byProvider.find((p) => p.provider === "Gemini")?.billedCents).toBe(5450);
    expect(f.byProvider.find((p) => p.provider === "Vercel")?.billedCents).toBe(10000);
    expect(f.churnPct).toBeNull();
    expect(f.cacCents).toBeNull();
  });
});

describe("automações administrativas", () => {
  it("valida, simula sem efeito, executa uma vez por evento e notifica só admins", async () => {
    expect(() => validateRule({ name: "x", trigger: "signup.created", conditions: [], actions: ["notify_admins"], enabled: false })).toThrow(/nome/);
    expect(() => validateRule({ name: "Regra", trigger: "nada" as never, conditions: [], actions: ["notify_admins"], enabled: false })).toThrow(/Gatilho/);
    await expect(saveRule(db, mkt.id, { name: "Novos cadastros", trigger: "signup.created", conditions: [], actions: ["notify_admins"], enabled: true })).rejects.toThrow(/não permite/);
    const id = await saveRule(db, owner.id, { name: "Novos cadastros", trigger: "signup.created", conditions: [{ field: "count", op: "gte", value: 1 }], actions: ["notify_admins", "log_alert"], enabled: true });
    const rule = (await listRules(db)).rules.find((r) => r.id === id)!;
    expect((await runRule(db, rule, new Date(), true)).status).toBe("simulated");
    expect((await pg.query<{ n: number }>("select count(*)::int n from admin_automation_runs")).rows[0].n).toBe(0);
    expect((await runRule(db, rule, new Date(), false)).status).toBe("succeeded");
    expect((await runRule(db, rule, new Date(), false)).status).toBe("skipped");
    const notified = (await pg.query<{ user_id: string }>("select user_id from notification_outbox where kind = 'admin_automation'")).rows.map((r) => r.user_id).sort();
    expect(notified).toEqual([owner.id, mkt.id, fin.id].sort());
  });
});

describe("playground e preferências", () => {
  const fake: AiModel = { name: "fake", generate: async (input) => ({ text: input.systemInstruction.includes("Marina Teste") ? "Você gastou R$ 0 (fictício)." : "?", functionCalls: [{ name: "create_transaction", args: {} }], usage: { inputTokens: 1000, outputTokens: 100 }, model: "fake-1" }) };
  it("usa só contexto fictício, não executa ferramenta e exige ai.manage", async () => {
    await expect(runPlayground(db, mkt.id, { instructions: "", message: "oi" }, fake)).rejects.toThrow(/não permite/);
    await expect(runPlayground(db, owner.id, { instructions: "", message: "oi" }, null)).rejects.toThrow(/não configurado/);
    const r = await runPlayground(db, owner.id, { instructions: "seja breve", message: "Quanto gastei?" }, fake);
    expect(r.answer).toMatch(/fictício/);
    expect(r.validation.join(" ")).toMatch(/não executadas/);
    expect((await pg.query<{ n: number }>("select count(*)::int n from transactions")).rows[0].n).toBe(0);
  });

  it("boas-vindas, tours e lições persistem por administrador; ids desconhecidos recusados", async () => {
    expect((await getAdminPrefs(db, owner.id)).welcomeSeenAt).toBeNull();
    await markWelcomeSeen(db, owner.id);
    await saveTourProgress(db, owner.id, "inicial", "paused", 4);
    await saveTourProgress(db, owner.id, "/super-admin/clientes", "completed", 99);
    await setLessonDone(db, owner.id, "zero.clientes", true);
    await expect(saveTourProgress(db, owner.id, "inexistente", "paused", 1)).rejects.toThrow(/desconhecido/);
    await expect(setLessonDone(db, owner.id, "x", true)).rejects.toThrow(/desconhecida/);
    const p = await getAdminPrefs(db, owner.id);
    expect(p.welcomeSeenAt).not.toBeNull();
    expect(p.tours.inicial).toMatchObject({ status: "paused", step: 4 });
    expect(p.tours["/super-admin/clientes"].step).toBe(5);
    expect(p.academy["zero.clientes"].done).toBe(true);
  });

  it("checklist de venda deriva de evidência real (nada marcado à mão)", async () => {
    const items = await readinessChecklist(db);
    expect(items.map((i) => i.key)).toEqual(expect.arrayContaining(["dominio", "banco", "auth", "email", "gemini", "whatsapp", "openfinance", "asaas", "preco", "checkout", "landing", "seguranca", "testes", "homologacao"]));
    expect(items.find((i) => i.key === "preco")?.state).toBe("homologado");
    expect(items.find((i) => i.key === "landing")?.state).toBe("homologado");
    expect(items.find((i) => i.key === "email")?.state).not.toBe("homologado");
  });
});
