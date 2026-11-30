import { describe, it, expect, vi, afterEach } from "vitest";
import { AsaasClient, verifyAsaasWebhook, safeAsaasUrl, asaasConfig } from "@/server/payments/asaas";
import { AsaasPaymentProvider, paymentProvider } from "@/server/payments/provider";
import { AsaasBillingProvider } from "@/server/billing/asaas";
import { billingProvider } from "@/server/billing/provider";
import { decimalToCents, centsToDecimal } from "@/server/finance/provider-money";
const cfg = { apiKey: "test-fake-key", webhookToken: "test-fake-token", environment: "sandbox" as const };
const payment = { id: "pay_1", customer: "cus_1", value: 0.3, dueDate: "2026-12-03", status: "PENDING", billingType: "PIX", invoiceUrl: "https://sandbox.asaas.com/i/1" };
function fake(responses: unknown[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const request = (async (url: string | URL, init?: RequestInit) => { calls.push({ url: String(url), init }); return Response.json(responses.shift()); }) as typeof fetch;
  return { calls, request };
}
afterEach(() => vi.unstubAllEnvs());
describe("contrato Asaas v3 sem rede", () => {
  it("centavos: 0,10 + 0,20; round-trip; rejeita precisão perdida", () => {
    expect(decimalToCents("0.10") + decimalToCents(0.2)).toBe(30);
    for (const n of [1,10,20,30,1990,100000000000]) expect(decimalToCents(centsToDecimal(n))).toBe(n);
    for (const v of [-1, NaN, Infinity, 0.1 + 0.2, "1.001", "1e3"]) expect(() => decimalToCents(v)).toThrow();
    expect(() => centsToDecimal(1.5)).toThrow();
  });
  it("cliente com notificações desligadas, token correto e ambiente explícito", async () => {
    const f = fake([{ id: "cus_1" }]);
    await new AsaasClient(cfg, f.request).createCustomer({ name: "Teste", cpfCnpj: "52998224725", externalReference: "local" });
    expect(f.calls[0].url).toBe("https://api-sandbox.asaas.com/v3/customers");
    expect(new Headers(f.calls[0].init?.headers).get("access_token")).toBe(cfg.apiKey);
    expect(JSON.parse(String(f.calls[0].init?.body))).toMatchObject({ notificationDisabled: true });
    expect(f.calls[0].init?.redirect).toBe("error");
  });
  it.each(["PIX", "BOLETO"] as const)("cria %s com valor decimal exato e sem correios", async method => {
    const f = fake([{ ...payment, billingType: method }]);
    const p = new AsaasPaymentProvider(new AsaasClient(cfg, f.request));
    expect((await p.createCharge({ customer: "cus_1", method, cents: 30, dueDate: "2026-12-03", reference: "r", description: "Teste" })).value).toBe(30);
    expect(JSON.parse(String(f.calls[0].init?.body))).toMatchObject({ billingType: method, value: 0.3, postalService: false });
  });
  it("PIX QR usa GET sem body", async () => {
    const f = fake([{ encodedImage: "base64", payload: "pix-teste", expirationDate: "2026-12-03" }]);
    expect((await new AsaasClient(cfg, f.request).pixQrCode("pay_1")).payload).toBe("pix-teste");
    expect(f.calls[0].url).toContain("/payments/pay_1/pixQrCode"); expect(f.calls[0].init?.body).toBeUndefined();
  });
  it("checkout recorrente e mudança futura de preço, sem aprovação simulada", async () => {
    const f = fake([{ id: "sub_1" }, { data: [{ ...payment, subscription: "sub_1" }] }, { id: "sub_1" }]);
    const p = new AsaasBillingProvider(new AsaasClient(cfg, f.request), async () => ({ customer: "cus_1", cents: 30, dueDate: "2026-12-03", reference: "r" }));
    expect(await p.createCheckout("w", "p", "https://app.test/return")).toEqual({ url: payment.invoiceUrl, subscriptionId: "sub_1" });
    await p.changePlan("sub_1", 20);
    expect(JSON.parse(String(f.calls[0].init?.body))).toMatchObject({ billingType: "BOLETO", cycle: "MONTHLY", value: 0.3 });
    expect(f.calls[2].init?.method).toBe("PUT");
    expect(JSON.parse(String(f.calls[2].init?.body))).toEqual({ value: 0.2, updatePendingPayments: false });
  });
  it("webhook rejeita token antes de parse; aceita campos novos e eventos assinados", () => {
    expect(verifyAsaasWebhook("invalid", new Headers(), cfg.webhookToken).ok).toBe(false);
    expect(verifyAsaasWebhook("{}", new Headers({ "asaas-access-token": "wrong" }), cfg.webhookToken).ok).toBe(false);
    const body = JSON.stringify({ id: "evt_1", event: "PAYMENT_RECEIVED", payment, future: true });
    const result = verifyAsaasWebhook(body, new Headers({ "asaas-access-token": cfg.webhookToken }), cfg.webhookToken);
    expect(result.ok).toBe(true); if (result.ok) expect(result.event.payment?.value).toBe(30);
    expect(verifyAsaasWebhook(body, new Headers({ "asaas-access-token": "" }), "").ok).toBe(false);
  });
  it("não configurado sem ambiente/chave/token; contas SaaS e clientes separadas", async () => {
    for (const k of ["ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN", "ASAAS_ENV", "ASAAS_PAYMENTS_API_KEY", "ASAAS_PAYMENTS_WEBHOOK_TOKEN", "ASAAS_PAYMENTS_ENV"]) vi.stubEnv(k, "");
    expect(billingProvider().name).toBe("none"); expect(paymentProvider("w").name).toBe("none");
    expect(await billingProvider().createCheckout("w", "p", "/")).toHaveProperty("error");
    vi.stubEnv("ASAAS_API_KEY", cfg.apiKey); vi.stubEnv("ASAAS_WEBHOOK_TOKEN", cfg.webhookToken); vi.stubEnv("ASAAS_ENV", "production");
    expect(asaasConfig()?.environment).toBe("production"); expect(paymentProvider("w").name).toBe("none");
  });
  it("falha HTTP não vaza segredo e nunca repete POST", async () => {
    const request = vi.fn().mockResolvedValue(new Response("segredo", { status: 500 }));
    await expect(new AsaasClient(cfg, request).createCustomer({ name: "T", cpfCnpj: "1", externalReference: "r" })).rejects.toThrow("Asaas HTTP 500");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("não permite links externos ou javascript", () => {
    expect(safeAsaasUrl("javascript:alert(1)")).toBeNull(); expect(safeAsaasUrl("https://asaas.com.evil.test/i")).toBeNull();
  });
});
