import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { decimalToCents, centsToDecimal } from "../finance/provider-money";

export interface AsaasConfig { apiKey: string; webhookToken: string; environment: "sandbox" | "production" }
export function asaasConfig(scope: "billing" | "payments" = "billing"): AsaasConfig | null {
  const prefix = scope === "billing" ? "ASAAS" : "ASAAS_PAYMENTS";
  const apiKey = process.env[`${prefix}_API_KEY`]?.trim();
  const webhookToken = process.env[`${prefix}_WEBHOOK_TOKEN`]?.trim();
  const environment = process.env[`${prefix}_ENV`]?.trim();
  return apiKey && webhookToken && (environment === "sandbox" || environment === "production")
    ? { apiKey, webhookToken, environment } : null;
}

const identifier = z.string().min(1).max(200);
const decimal = z.union([z.number(), z.string()]).transform(decimalToCents);
const paymentSchema = z.object({
  id: identifier, customer: identifier, subscription: identifier.nullish(),
  value: decimal, status: z.string(), dueDate: z.iso.date(),
  paymentDate: z.iso.date().nullish(), confirmedDate: z.iso.date().nullish(),
  externalReference: z.string().nullish(), billingType: z.enum(["PIX", "BOLETO", "CREDIT_CARD", "UNDEFINED"]),
  invoiceUrl: z.string().nullish(), bankSlipUrl: z.string().nullish(),
});
export type AsaasPayment = z.infer<typeof paymentSchema>;
export interface AsaasEvent { id: string; event: string; payment?: AsaasPayment; subscription?: { id: string; externalReference?: string | null }; }

/** Autentica antes de JSON.parse. Hashes de tamanho fixo evitam comparação por comprimento. */
export function verifyAsaasWebhook(raw: string, headers: Headers, token: string):
  { ok: true; event: AsaasEvent } | { ok: false; reason: string } {
  const provided = headers.get("asaas-access-token");
  if (!token || !provided || !timingSafeEqual(createHash("sha256").update(token).digest(), createHash("sha256").update(provided).digest())) {
    return { ok: false, reason: "Token inválido." };
  }
  try {
    const envelope = z.object({ id: identifier, event: z.string().min(1).max(100), payment: z.unknown().optional(), subscription: z.object({ id: identifier, externalReference: z.string().nullish() }).optional() }).parse(JSON.parse(raw));
    const payment = envelope.event.startsWith("PAYMENT_") ? paymentSchema.parse(envelope.payment) : undefined;
    return { ok: true, event: { id: envelope.id, event: envelope.event, payment, subscription: envelope.subscription } };
  } catch { return { ok: false, reason: "Evento inválido." }; }
}

export function safeAsaasUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && ["www.asaas.com", "asaas.com", "sandbox.asaas.com"].includes(u.hostname) ? u.href : null;
  } catch { return null; }
}

/** Cliente v3 sem retry automático de POST. Erros não carregam corpo, chave nem dados pessoais. */
export class AsaasClient {
  readonly baseUrl: string;
  constructor(readonly config: AsaasConfig, private readonly request: typeof fetch = fetch) {
    this.baseUrl = config.environment === "sandbox" ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3";
  }
  private async call(path: string, method = "GET", body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.request(`${this.baseUrl}${path}`, {
        method, headers: { access_token: this.config.apiKey, "Content-Type": "application/json", "User-Agent": "PaymentsIntegration/1.0" },
        body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new Error("Asaas indisponível; resultado incerto. Concilie antes de repetir."); }
    if (!res.ok) throw new Error(`Asaas HTTP ${res.status}. Concilie antes de repetir.`);
    try { return await res.json(); } catch { throw new Error("Resposta inválida do Asaas. Concilie antes de repetir."); }
  }
  async createCustomer(input: { name: string; cpfCnpj: string; externalReference: string }) {
    return z.object({ id: identifier }).parse(await this.call("/customers", "POST", { ...input, notificationDisabled: true }));
  }
  async createPayment(input: { customer: string; method: "PIX" | "BOLETO"; cents: number; dueDate: string; reference: string; description: string }) {
    return paymentSchema.parse(await this.call("/payments", "POST", {
      customer: input.customer, billingType: input.method, value: centsToDecimal(input.cents), dueDate: input.dueDate,
      externalReference: input.reference, description: input.description, postalService: false,
      interest: { value: 0 }, fine: { value: 0 },
    }));
  }
  async pixQrCode(id: string) {
    return z.object({ encodedImage: z.string().max(500_000), payload: z.string().min(1).max(10_000), expirationDate: z.string() })
      .parse(await this.call(`/payments/${encodeURIComponent(id)}/pixQrCode`));
  }
  async createSubscription(input: { customer: string; cents: number; dueDate: string; reference: string; returnUrl: string }) {
    return z.object({ id: identifier }).parse(await this.call("/subscriptions", "POST", {
      customer: input.customer, billingType: "BOLETO", value: centsToDecimal(input.cents), nextDueDate: input.dueDate,
      cycle: "MONTHLY", externalReference: input.reference, description: "Assinatura mensal",
      callback: { successUrl: input.returnUrl, autoRedirect: false },
      sendPaymentByPostalService: false, interest: { value: 0 }, fine: { value: 0 },
    }));
  }
  async subscriptionPayments(id: string) {
    return z.object({ data: z.array(paymentSchema) }).parse(await this.call(`/subscriptions/${encodeURIComponent(id)}/payments?limit=100`)).data;
  }
  async changeSubscription(id: string, cents: number) {
    return z.object({ id: identifier }).parse(await this.call(`/subscriptions/${encodeURIComponent(id)}`, "PUT", {
      value: centsToDecimal(cents), updatePendingPayments: false,
    }));
  }
}
