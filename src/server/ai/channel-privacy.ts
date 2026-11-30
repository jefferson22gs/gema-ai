import type { Queryable } from "@/lib/db/types";
import type { ActorContext } from "../context";

/**
 * Privacidade do WhatsApp (HML-02): cada consulta que expõe dado pessoal pertence a uma categoria que o titular liga
 * ou desliga em Integrações → WhatsApp (`channel_accounts.show_*`), na conta de canal DO WORKSPACE da conversa.
 * Ferramenta de leitura nova precisa ser classificada aqui ou declarada como não sensível (tests/ai/channel-privacy.test.ts).
 */
export type PrivacyCategory = "balances" | "transactions" | "documents";

export const CHANNEL_PRIVACY: Record<string, PrivacyCategory> = {
  bank_balances: "balances", list_credit_cards: "balances", cashflow_forecast: "balances", simulate_purchase: "balances",
  financial_health: "balances", net_worth: "balances", generate_report: "balances", biz_dre: "balances", biz_list_overdue: "balances",
  crm_pipeline_summary: "balances",
  list_transactions: "transactions",
  search_documents: "documents",
};

const COLUMN: Record<PrivacyCategory, "show_balances" | "show_transactions" | "show_documents"> = {
  balances: "show_balances", transactions: "show_transactions", documents: "show_documents",
};

export const PRIVACY_LABEL: Record<PrivacyCategory, string> = {
  balances: "saldos e valores consolidados", transactions: "lançamentos", documents: "documentos",
};

/** Fora do WhatsApp, sempre permitido. No WhatsApp, só com a opção ligada na conta de canal deste workspace. */
export async function channelAllows(q: Queryable, ctx: Pick<ActorContext, "channel" | "userId" | "workspaceId">, category: PrivacyCategory): Promise<boolean> {
  if (ctx.channel !== "whatsapp") return true;
  const [pref] = await q.query<{ allowed: boolean }>(
    `select ${COLUMN[category]} as allowed from channel_accounts
     where user_id = $1 and workspace_id = $2 and status = 'verified' order by verified_at desc limit 1`,
    [ctx.userId, ctx.workspaceId],
  );
  return Boolean(pref?.allowed);
}
