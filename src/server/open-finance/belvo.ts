import type { BankProvider } from "./types";
import { BankProviderError } from "./types";

/**
 * OF-05 — Adaptador Belvo: SOMENTE a forma (interface). Não implementado e não contratado.
 * Existe para documentar o contrato que um segundo provedor precisa cumprir e garantir em tipo que trocar de provedor
 * não exige mudar o resto do sistema. Toda chamada falha com erro explícito — nunca devolve dados simulados.
 * Para implementar: credenciais Belvo (secret id/password), widget oficial, webhooks assinados e testes de contrato
 * equivalentes a tests/integrations/open-finance.test.ts.
 */
export class BelvoNotImplementedProvider implements BankProvider {
  readonly name = "belvo" as const;
  static readonly status = "not_implemented" as const;

  private async fail(): Promise<never> {
    throw new BankProviderError("Provedor Belvo não implementado nesta versão. Use a Pluggy.", 501, false);
  }

  createConnectToken() { return this.fail(); }
  listInstitutions() { return this.fail(); }
  getItem() { return this.fail(); }
  listAccounts() { return this.fail(); }
  listTransactions() { return this.fail(); }
  refreshItem() { return this.fail(); }
  deleteItem() { return this.fail(); }
  verifyWebhook() { return { ok: false as const, reason: "Provedor Belvo não implementado." }; }
}
