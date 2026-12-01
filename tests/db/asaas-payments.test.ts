import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, describe, it, expect, vi, afterEach } from "vitest";
import type { Database } from "@/lib/db/types";
import { createTestDb, createUser, asUser, asAnon } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";
import { requestPaymentOperation, executePaymentOperation, applyAsaasEvent, generateCollectionReminders } from "@/server/services/payments";
import { AsaasClient, type AsaasEvent } from "@/server/payments/asaas";
const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/lib/db", () => ({ db: new Proxy({}, { get: (_, p) => (state.db as unknown as Record<string | symbol, unknown>)[p] }) }));
let pg: PGlite, db: Database, owner: string, other: string, ws: string, title: string, opId: string;
const cfg = { apiKey: "test-fake-key", webhookToken: "test-fake-token", environment: "sandbox" as const };
const ctx = () => ({ userId: owner, workspaceId: ws, timezone: "America/Sao_Paulo", now: new Date("2026-11-30T15:00:00Z"), channel: "dashboard" as const });
const payment = { id: "pay_db", customer: "cus_db", value: 30, dueDate: "2026-12-03", status: "PENDING", billingType: "PIX", invoiceUrl: "https://sandbox.asaas.com/i/db" };
const event = (id: string, name = "PAYMENT_RECEIVED"): AsaasEvent => ({ id, event: name, payment: { ...payment, billingType: "PIX", value: 3000, paymentDate: "2026-12-03" } });
beforeAll(async () => {
  pg = await createTestDb(); db = pgliteDatabase(pg); state.db = db;
  owner = (await createUser(pg, "owner@asaas.test")).id; other = (await createUser(pg, "other@asaas.test")).id;
  ws = await asUser(pg, owner, async tx => (await tx.query<{ id: string }>("select create_workspace('Teste','business') as id")).rows[0].id);
  const account = await asUser(pg, owner, async tx => (await tx.query<{ id: string }>("insert into crm_accounts(workspace_id,name,tax_id) values($1,'Cliente','52998224725') returning id", [ws])).rows[0].id);
  title = await asUser(pg, owner, async tx => (await tx.query<{ id: string }>("insert into biz_titles(workspace_id,kind,description,amount_cents,competence_date,due_date,crm_account_id) values($1,'receivable','Teste',3000,'2026-11-30','2026-12-03',$2) returning id", [ws, account])).rows[0].id);
});
afterAll(async () => pg?.close()); afterEach(() => vi.unstubAllEnvs());
describe("PAY-01 / SAAS-02 banco real local", () => {
  it("sem configuração/sem confirmação não cria operação", async () => {
    await expect(db.asUser(owner, q => requestPaymentOperation({ q, ctx: ctx() }, { kind: "charge", titleId: title, confirmed: true }, false))).rejects.toThrow("Não configurado");
    await expect(db.asUser(owner, q => requestPaymentOperation({ q, ctx: ctx() }, { kind: "charge", titleId: title, confirmed: false }, true))).rejects.toThrow("confirme");
    expect((await pg.query("select * from payment_operations")).rows).toHaveLength(0);
  });
  it("reserva cobrança derivada do título e deduplica solicitação", async () => {
    const request = () => db.asUser(owner, q => requestPaymentOperation({ q, ctx: ctx() }, { kind: "charge", titleId: title, method: "PIX", confirmed: true }, true));
    opId = await request(); expect(await request()).toBe(opId);
    expect((await pg.query<{ amount_cents: number }>("select amount_cents from payment_operations where id=$1", [opId])).rows[0].amount_cents).toBe(3000);
    expect((await pg.query("select * from system_jobs where kind='payments.execute'")).rows).toHaveLength(1);
  });
  it("RLS: outro usuário não lê nem escreve; anon recusado; cliente não forja pagamento", async () => {
    expect(await asUser(pg, other, async tx => (await tx.query("select id from payment_operations")).rows)).toEqual([]);
    await expect(asUser(pg, other, tx => tx.query("update payment_operations set status='paid' where id=$1", [opId]))).rejects.toThrow(/permission denied/);
    await expect(asUser(pg, owner, tx => tx.query("select customer_tax_id from payment_operations"))).rejects.toThrow(/permission denied/);
    await expect(asAnon(pg, tx => tx.query("select id from payment_operations"))).rejects.toThrow(/permission denied/);
    await expect(db.asUser(other, q => requestPaymentOperation({ q, ctx: { ...ctx(), userId: other } }, { kind: "charge", titleId: title, confirmed: true }, true))).rejects.toThrow(/permissão/);
    await expect(asUser(pg, owner, tx => tx.query("select public.biz_register_payment($1::uuid,$2::uuid,3000::bigint,current_date,'pix'::text,'x'::text,'x'::text)", [ws,title]))).rejects.toThrow(/permission denied/);
  });
  it("worker fake cria cobrança, persiste PIX, não baixa por resposta HTTP", async () => {
    const responses = [{ id: "cus_db" }, payment, { encodedImage: "x", payload: "pix-fake", expirationDate: "2026-12-03" }];
    const request = vi.fn(async () => Response.json(responses.shift()));
    const client = new AsaasClient(cfg, request);
    await executePaymentOperation(db, ws, opId, client, "https://app.test/return");
    await executePaymentOperation(db, ws, opId, client, "https://app.test/return");
    expect(request).toHaveBeenCalledTimes(3);
    expect((await pg.query("select paid_cents from biz_titles where id=$1", [title])).rows[0]).toEqual({ paid_cents: 0 });
    expect((await pg.query("select status,pix_payload,customer_tax_id from payment_operations where id=$1", [opId])).rows[0]).toEqual({ status: "pending", pix_payload: "pix-fake", customer_tax_id: null });
  });
  it("régua -3/0/+3 dias: só titular e dashboard; sem duplicação", async () => {
    for (const date of ["2026-11-30", "2026-12-03", "2026-12-06"]) {
      await db.asService(q => generateCollectionReminders(q, ws, new Date(`${date}T15:00:00Z`)));
      await db.asService(q => generateCollectionReminders(q, ws, new Date(`${date}T15:00:00Z`)));
    }
    const rows = (await pg.query<{ user_id: string; channels: string[] }>("select user_id,channels from notification_outbox where kind='payment.reminder'")).rows;
    expect(rows).toHaveLength(3); expect(rows.every(r => r.user_id === owner && r.channels.join() === "dashboard")).toBe(true);
  });
  it("valor incorreto e workspace estranho não baixam; transação desfaz dedupe", async () => {
    await expect(applyAsaasEvent(db, ws, "payments", { ...event("wrong"), payment: { ...event("wrong").payment!, value: 1 } })).rejects.toThrow(/incompatível/);
    expect((await pg.query("select * from billing_events where provider_event_id='wrong'")).rows).toHaveLength(0);
    await expect(applyAsaasEvent(db, "00000000-0000-0000-0000-000000000000", "payments", event("foreign"))).rejects.toThrow(/Vínculo/);
  });
  it("CONFIRMED + RECEIVED + replay = uma baixa; OVERDUE atrasado não regride", async () => {
    expect(await applyAsaasEvent(db, ws, "payments", event("confirmed", "PAYMENT_CONFIRMED"))).toBe("applied");
    expect(await applyAsaasEvent(db, ws, "payments", event("confirmed", "PAYMENT_CONFIRMED"))).toBe("duplicate");
    await applyAsaasEvent(db, ws, "payments", event("received"));
    await applyAsaasEvent(db, ws, "payments", event("late", "PAYMENT_OVERDUE"));
    expect((await pg.query("select * from biz_title_payments where title_id=$1", [title])).rows).toHaveLength(1);
    expect((await pg.query("select paid_cents,status from biz_titles where id=$1", [title])).rows[0]).toEqual({ paid_cents: 3000, status: "paid" });
  });
  it("estorno preserva histórico e reabre título; evento pago atrasado não rebaixa", async () => {
    await applyAsaasEvent(db, ws, "payments", event("refund", "PAYMENT_REFUNDED"));
    await applyAsaasEvent(db, ws, "payments", event("oldpaid"));
    expect((await pg.query("select paid_cents,status from biz_titles where id=$1", [title])).rows[0]).toEqual({ paid_cents: 0, status: "open" });
  });
  it("timeout fica em review e reexecução não repete criação", async () => {
    const id = (await pg.query<{ id: string }>(`insert into payment_operations(workspace_id,owner_id,kind,plan_id,amount_cents,method,due_date,customer_name,customer_tax_id)
      values($1,$2,'subscription','business',11990,'BOLETO',current_date,'Teste','52998224725') returning id`, [ws,owner])).rows[0].id;
    const request = vi.fn(async () => { throw new Error("test-fake-timeout"); });
    const client = new AsaasClient(cfg, request);
    await executePaymentOperation(db, ws, id, client, "https://app.test"); await executePaymentOperation(db, ws, id, client, "https://app.test");
    expect(request).toHaveBeenCalledTimes(1);
    expect((await pg.query("select status from payment_operations where id=$1", [id])).rows[0]).toEqual({ status: "review" });
  });
  it("assinatura: criação não ativa; pagamento ativa; troca de plano só no novo ciclo", async () => {
    // Plano único (01/12/2026): "complete" é o único à venda. Um segundo plano de teste mantém a cobertura do
    // mecanismo de troca de plano (usado, por exemplo, para migrar assinaturas históricas).
    await pg.query(`insert into plans (id, name, description, price_cents, trial_days, features, limits, is_public, active, sort_order, workspace_kinds)
      values ('teste_troca', 'Troca', 'Plano de teste', 1500, 0, '{finance}', '{}', true, true, 90, '{personal}') on conflict (id) do nothing`);
    const personal = (await createUser(pg, "subscriber@asaas.test"));
    const actor = { ...ctx(), userId: personal.id, workspaceId: personal.personalWorkspaceId };
    const request = (kind: string, planId: string) => db.asUser(personal.id, q => requestPaymentOperation({ q, ctx: actor }, { kind, planId, name: "Teste", taxId: "52998224725", confirmed: true }, true));
    await expect(request("subscription", "premium")).rejects.toThrow(); // plano antigo fora de venda
    const id = await request("subscription", "complete");
    const [row] = (await pg.query<{ amount_cents: number }>("select amount_cents from payment_operations where id=$1", [id])).rows;
    const responses = [{ id: "cus_sub" }, { id: "sub_db" }, { data: [{ ...payment, customer: "cus_sub", value: row.amount_cents / 100, subscription: "sub_db" }] }];
    await executePaymentOperation(db, actor.workspaceId, id, new AsaasClient(cfg, vi.fn(async () => Response.json(responses.shift()))), "https://app.test/return");
    expect((await pg.query("select status from subscriptions where workspace_id=$1", [actor.workspaceId])).rows[0]).toEqual({ status: "trialing" });
    const ev = (eventId: string, value: number, due: string): AsaasEvent => ({ id: eventId, event: "PAYMENT_RECEIVED", payment: { ...payment, id: eventId, customer: "cus_sub", value, billingType: "BOLETO", subscription: "sub_db", dueDate: due } });
    await applyAsaasEvent(db, actor.workspaceId, "billing", ev("s-paid", row.amount_cents, "2026-12-01"));
    expect(await applyAsaasEvent(db, actor.workspaceId, "billing", ev("s-paid", row.amount_cents, "2026-12-01"))).toBe("duplicate");
    const change = await request("change_plan", "teste_troca");
    const amount = (await pg.query<{ amount_cents: number }>("select amount_cents from payment_operations where id=$1", [change])).rows[0].amount_cents;
    await executePaymentOperation(db, actor.workspaceId, change, new AsaasClient(cfg, vi.fn(async () => Response.json({ id: "sub_db" }))), "https://app.test");
    expect((await pg.query("select plan_id from subscriptions where workspace_id=$1", [actor.workspaceId])).rows[0]).toEqual({ plan_id: "complete" });
    await applyAsaasEvent(db, actor.workspaceId, "billing", ev("s-next", amount, "2027-01-01"));
    await applyAsaasEvent(db, actor.workspaceId, "billing", ev("s-old", row.amount_cents, "2026-12-01"));
    expect((await pg.query("select plan_id,status from subscriptions where workspace_id=$1", [actor.workspaceId])).rows[0]).toEqual({ plan_id: "teste_troca", status: "active" });
  });
  it("webhook real recusa token, aplica rate limit e não produz baixa", async () => {
    vi.stubEnv("ASAAS_PAYMENTS_API_KEY", cfg.apiKey); vi.stubEnv("ASAAS_PAYMENTS_WEBHOOK_TOKEN", cfg.webhookToken);
    vi.stubEnv("ASAAS_PAYMENTS_ENV", "sandbox"); vi.stubEnv("ASAAS_PAYMENTS_WORKSPACE_ID", ws);
    const { POST } = await import("@/app/api/webhooks/payments/route");
    await pg.exec("delete from rate_limits");
    for (let i=0;i<20;i++) expect((await POST(new Request(`https://app.test/api/webhooks/payments?workspaceId=${ws}`, { method: "POST", body: "{}" }))).status).toBe(401);
    expect((await POST(new Request(`https://app.test/api/webhooks/payments?workspaceId=${ws}`, { method: "POST", body: "{}" }))).status).toBe(429);
    await pg.exec("delete from rate_limits");
    const body = JSON.stringify({ id: "route-valid", event: "PAYMENT_REFUNDED", payment: { ...payment, paymentDate: "2026-12-03" } });
    const req = () => new Request(`https://app.test/api/webhooks/payments?workspaceId=${ws}`, { method: "POST", headers: { "asaas-access-token": cfg.webhookToken }, body });
    expect((await POST(req())).status).toBe(200);
    expect(await (await POST(req())).json()).toEqual({ status: "duplicate" });
  });
});
