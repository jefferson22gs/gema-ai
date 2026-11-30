import type { BillingProvider, BillingEvent } from "./provider";
import { AsaasClient, safeAsaasUrl, verifyAsaasWebhook } from "../payments/asaas";

export interface CheckoutDetails { customer: string; cents: number; dueDate: string; reference: string; }
/** Checkout = fatura hospedada da primeira cobrança BOLETO da recorrência mensal. Não coleta cartão. */
export class AsaasBillingProvider implements BillingProvider {
  readonly name = "asaas";
  constructor(readonly client: AsaasClient, private readonly resolve?: (workspace: string, plan: string) => Promise<CheckoutDetails>) {}
  async createCheckout(workspaceId: string, planId: string, returnUrl: string): Promise<{ url: string; subscriptionId?: string } | { error: string }> {
    if (!this.resolve) return { error: "Solicite o checkout pelo painel, com confirmação do titular." };
    const input = await this.resolve(workspaceId, planId);
    const sub = await this.client.createSubscription({ ...input, returnUrl });
    const payments = await this.client.subscriptionPayments(sub.id);
    const url = safeAsaasUrl(payments[0]?.invoiceUrl);
    if (!url) throw new Error("Fatura ainda indisponível; concilie a assinatura antes de repetir.");
    return { url, subscriptionId: sub.id };
  }
  changePlan(subscriptionId: string, cents: number) { return this.client.changeSubscription(subscriptionId, cents); }
  verifyWebhook(raw: string, headers: Headers): ReturnType<BillingProvider["verifyWebhook"]> {
    const result = verifyAsaasWebhook(raw, headers, this.client.config.webhookToken);
    if (!result.ok) return result;
    const p = result.event.payment;
    const workspaceId = p?.externalReference?.split(":")[0];
    if (!workspaceId || !/^[0-9a-f-]{36}$/i.test(workspaceId) || !p?.subscription) return { ok: false, reason: "Evento requer resolução pelo vínculo persistido." };
    const types: Record<string, BillingEvent["type"]> = { PAYMENT_CONFIRMED: "invoice.paid", PAYMENT_RECEIVED: "invoice.paid", PAYMENT_OVERDUE: "invoice.payment_failed", PAYMENT_REFUNDED: "subscription.cancelled" };
    const type = types[result.event.event];
    if (!type) return { ok: false, reason: "Evento não aplicável." };
    return { ok: true, event: { id: result.event.id, type, workspaceId, providerSubscriptionId: p.subscription } };
  }
}
