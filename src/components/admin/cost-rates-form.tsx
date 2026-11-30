"use client";

import { useActionState } from "react";
import { saveCostRatesAction, type CostFormState } from "@/app/super-admin/custos/actions";
import { Alert, Button, Field, Input } from "@/components/ui/primitives";

export interface CostRatesValues {
  usdBrlCents: number;
  perEmailCents: number;
  perWhatsappMessageCents: number;
  perBankConnectionMonthCents: number;
  perGbStorageMonthCents: number;
  fixedPerWorkspaceMonthCents: number;
  paymentFeePct: number;
  paymentFeeFixedCents: number;
  minMarginPct: number;
  maxAiSharePct: number;
  note: string | null;
}

const reais = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export function CostRatesForm({ v }: { v: CostRatesValues }) {
  const [state, action, pending] = useActionState<CostFormState, FormData>(saveCostRatesAction, {});
  const f = (name: string, label: string, value: string, hint?: string) => (
    <Field label={label} htmlFor={`cr-${name}`} hint={hint}><Input id={`cr-${name}`} name={name} inputMode="decimal" defaultValue={value} required /></Field>
  );
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {f("usd_brl", "Cotação US$ → R$", reais(v.usdBrlCents))}
        {f("per_email", "R$ por e-mail", reais(v.perEmailCents))}
        {f("per_whatsapp", "R$ por mensagem WhatsApp", reais(v.perWhatsappMessageCents), "Cloud API cobra por conversa; Evolution é infra própria")}
        {f("per_bank", "R$ por conexão bancária/mês", reais(v.perBankConnectionMonthCents), "Conforme contrato Pluggy")}
        {f("per_gb", "R$ por GB armazenado/mês", reais(v.perGbStorageMonthCents))}
        {f("fixed", "R$ fixo por workspace/mês", reais(v.fixedPerWorkspaceMonthCents), "Hospedagem, banco e monitoramento rateados")}
        {f("fee_pct", "Taxa do gateway (%)", String(v.paymentFeePct))}
        {f("fee_fixed", "Taxa fixa por cobrança (R$)", reais(v.paymentFeeFixedCents))}
        {f("min_margin", "Margem mínima (%)", String(v.minMarginPct))}
        {f("max_ai_share", "Alerta: IA acima de (% do custo)", String(v.maxAiSharePct))}
      </div>
      <Field label="Observação" htmlFor="cr-note"><Input id="cr-note" name="note" maxLength={300} defaultValue={v.note ?? ""} /></Field>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}
      <Button disabled={pending}>{pending ? "Salvando…" : "Salvar nova versão"}</Button>
    </form>
  );
}
