import { AsaasClient, asaasConfig, verifyAsaasWebhook, type AsaasEvent } from "./asaas";

export interface PaymentProvider {
  readonly name: string;
  createCharge(input: { customer: string; method: "PIX" | "BOLETO"; cents: number; dueDate: string; reference: string; description: string }): ReturnType<AsaasClient["createPayment"]>;
  verifyWebhook(raw: string, headers: Headers): { ok: true; event: AsaasEvent } | { ok: false; reason: string };
}
export class UnconfiguredPaymentProvider implements PaymentProvider {
  readonly name = "none";
  async createCharge(): ReturnType<AsaasClient["createPayment"]> { throw new Error("Não configurado. Nenhuma cobrança foi criada."); }
  verifyWebhook() { return { ok: false as const, reason: "Não configurado" }; }
}
export class AsaasPaymentProvider implements PaymentProvider {
  readonly name = "asaas";
  constructor(readonly client: AsaasClient) {}
  createCharge(input: Parameters<AsaasClient["createPayment"]>[0]) { return this.client.createPayment(input); }
  verifyWebhook(raw: string, headers: Headers) { return verifyAsaasWebhook(raw, headers, this.client.config.webhookToken); }
}
/** Conta recebedora explicitamente limitada a UM workspace. Nunca reutiliza chave de assinatura SaaS. */
export function paymentProvider(workspaceId: string): PaymentProvider {
  const config = asaasConfig("payments");
  return config && process.env.ASAAS_PAYMENTS_WORKSPACE_ID === workspaceId
    ? new AsaasPaymentProvider(new AsaasClient(config)) : new UnconfiguredPaymentProvider();
}
