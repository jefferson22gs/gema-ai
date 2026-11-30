import { Suspense } from "react";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { requireSession, actorContext } from "@/server/session";
import { paymentProvider } from "@/server/payments/provider";
import { billingProvider } from "@/server/billing/provider";
import { listPaymentOperations } from "@/server/services/payments";
import { listTitles, bizFinanceAccess } from "@/server/services/business-finance";
import { listPublicPlans } from "@/server/billing/plans";
import { ActionForm } from "@/components/app/action-form";
import { Alert, Card, CardBody, CardHeader, Field, Input, Select, PageHeader, Skeleton } from "@/components/ui/primitives";
import { requestPaymentAction } from "./actions";

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  const data = await db.asUser(s.userId, async q => ({
    operations: await listPaymentOperations({ q, ctx }),
    access: await bizFinanceAccess(q, ctx.workspaceId),
    titles: await listTitles({ q, ctx }, { kind: "receivable" }),
    plans: (await listPublicPlans(q)).filter(p => p.workspace_kinds.includes(s.workspace.kind)),
  }));
  const charges = paymentProvider(ctx.workspaceId).name !== "none";
  const billing = billingProvider().name === "asaas";
  return <div className="space-y-6">
    <Alert title="Cobranças e assinatura são operações diferentes">A cobrança ao cliente usa a conta recebedora da sua empresa. A assinatura paga o SaaS. Nenhum lembrete é enviado automaticamente ao cliente; os avisos ficam no seu painel.</Alert>
    <Card><CardHeader title="Cobrar título a receber" /><CardBody>
      {!charges ? <Alert tone="warning" title="Não configurado">Conta Asaas da empresa não configurada para este workspace.</Alert> : data.access.write && data.access.business ?
        <ActionForm action={requestPaymentAction} submitLabel="Confirmar criação da cobrança">
          <input type="hidden" name="kind" value="charge" />
          <Field label="Título (cliente CRM com CPF/CNPJ obrigatório)" htmlFor="charge-title"><Select id="charge-title" name="titleId" required><option value="">Selecione</option>{data.titles.map(t => <option key={t.id} value={t.id}>{t.description} — {formatCents(t.open_cents)}</option>)}</Select></Field>
          <Field label="Forma de pagamento" htmlFor="charge-method"><Select id="charge-method" name="method"><option value="PIX">PIX</option><option value="BOLETO">Boleto</option></Select></Field>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="confirmed" required />Autorizo compartilhar os dados do cliente com o Asaas e criar esta cobrança.</label>
        </ActionForm> : <p>Sem permissão para criar cobranças.</p>}
    </CardBody></Card>
    <Card><CardHeader title="Assinatura do SaaS" description="Mensal por boleto. Trocas afetam cobranças futuras, sem pró-rata; plano muda somente após pagamento do novo valor." /><CardBody>
      {!billing ? <Alert tone="warning" title="Não configurado">Nenhum pagamento foi processado.</Alert> : s.workspace.role === "owner" ?
        <ActionForm action={requestPaymentAction} submitLabel="Confirmar solicitação de assinatura">
          <Field label="Operação" htmlFor="bill-kind"><Select id="bill-kind" name="kind"><option value="subscription">Criar assinatura</option><option value="change_plan">Upgrade ou downgrade</option></Select></Field>
          <Field label="Plano mensal" htmlFor="bill-plan"><Select id="bill-plan" name="planId" required>{data.plans.map(p => <option key={p.id} value={p.id}>{p.name} — {formatCents(p.price_cents)}/mês</option>)}</Select></Field>
          <Field label="Nome do pagador (nova assinatura)" htmlFor="bill-name"><Input id="bill-name" name="name" maxLength={160} /></Field>
          <Field label="CPF/CNPJ do pagador (nova assinatura)" htmlFor="bill-tax"><Input id="bill-tax" name="taxId" maxLength={18} /></Field>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="confirmed" required />Confirmo a contratação ou alteração mensal indicada.</label>
        </ActionForm> : <p>Somente o titular pode contratar ou alterar a assinatura.</p>}
    </CardBody></Card>
    <Card><CardHeader title="Suas solicitações" /><CardBody><ul className="space-y-4">{data.operations.map(o => <li key={o.id} className="space-y-1 border-b border-border pb-3 text-sm">
      <p>{o.kind === "charge" ? "Cobrança de cliente" : "Assinatura SaaS"} · {formatCents(Number(o.amount_cents))} · {o.status}</p>
      {o.last_error ? <Alert tone="warning">{o.last_error}</Alert> : null}
      {o.checkout_url ? <a href={o.checkout_url} rel="noopener noreferrer" target="_blank" className="text-gold underline">Abrir fatura Asaas</a> : null}
      {o.pix_payload ? <Field label="PIX copia e cola" htmlFor={`pix-${o.id}`}><Input id={`pix-${o.id}`} readOnly value={o.pix_payload} /></Field> : null}
    </li>)}</ul>{!data.operations.length ? <p>Nenhuma solicitação.</p> : null}</CardBody></Card>
  </div>;
}
export default function PaymentsPage() { return <><PageHeader title="Cobranças e contratação" /><Suspense fallback={<Skeleton className="h-80" />}><Content /></Suspense></>; }
