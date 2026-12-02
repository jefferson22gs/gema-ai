import type { Metadata } from "next";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { AdminTable } from "@/components/admin/table";
import { Kpi, NoData, Section } from "@/components/admin/ui";
import { Alert, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { COST_PROVIDERS, costEntries, saasFinance } from "@/server/admin/finance";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView, billingEvents } from "@/server/admin/queries";
import { billingProvider } from "@/server/billing/provider";
import { requireAdminPermission } from "@/server/session";
import { costEntryAction } from "../occ-actions";

export const metadata: Metadata = { title: "Financeiro SaaS" };
const money = (v: number | null) => (v === null ? <NoData /> : formatCents(v));

async function Finance() {
  const s = await requireAdminPermission("billing.read");
  await auditAdminView(s.userId, "financeiro");
  const f = await saasFinance(db);
  const [entries, events] = await Promise.all([costEntries(db, f.month), billingEvents()]);
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "billing.manage");
  return (
    <div className="space-y-6">
      {billingProvider().name === "none" ? <Alert tone="warning" title="Cobrança não configurada">Nenhum provedor de pagamento ativo: nenhuma cobrança real é processada e a receita fica zerada até o Asaas ser homologado.</Alert> : null}
      <p className="text-xs text-subtle">Mês de referência {f.month}. Somente o negócio App Assessor: finanças dos assinantes nunca entram aqui.</p>
      <div data-tour="fin-kpis" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="MRR" value={formatCents(f.mrrCents)} help="Preço mensal × assinaturas pagas ativas." />
        <Kpi label="ARR" value={formatCents(f.arrCents)} help="MRR × 12 (projeção anualizada, não receita realizada)." />
        <Kpi label="Receita recebida" value={formatCents(f.receivedCents)} help="Pagamentos de assinatura confirmados no mês." />
        <Kpi label="Receita prevista" value={formatCents(f.expectedCents)} help="Cobranças do mês ainda pendentes." />
        <Kpi label="Inadimplência" value={formatCents(f.overdueCents)} tone={f.overdueCents ? "warning" : undefined} help="Cobranças vencidas não pagas." />
        <Kpi label="Reembolsos" value={formatCents(f.refundedCents)} help="Valores estornados no mês." />
        <Kpi label="Custos totais" value={formatCents(f.totalCostCents)} hint={`${formatCents(f.billedCents)} faturados`} help="Faturado substitui estimado por provedor. Inclui taxas de pagamento." />
        <Kpi label="Resultado do mês" value={formatCents(f.netCents)} tone={f.netCents < 0 ? "danger" : "success"} help="Receita recebida − reembolsos − custos totais (estimativa gerencial, não contábil)." />
      </div>
      <div data-tour="fin-unit" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="ARPU" value={money(f.arpuCents)} help="Receita média por assinante pagante (MRR ÷ pagantes)." />
        <Kpi label="Margem de contribuição" value={f.contributionMarginPct === null ? <NoData /> : `${f.contributionMarginPct.toLocaleString("pt-BR")}%`} help="(MRR − custos variáveis) ÷ MRR." />
        <Kpi label="Churn mensal" value={f.churnPct === null ? <NoData /> : `${f.churnPct.toLocaleString("pt-BR")}%`} help="Cancelamentos do mês ÷ assinaturas existentes no início." />
        <Kpi label="LTV" value={money(f.ltvCents)} help="Margem por assinante ÷ churn. Sem churn medido, fica sem dados." />
        <Kpi label="CAC" value={money(f.cacCents)} help="Investimento das campanhas do mês ÷ novas assinaturas pagas." />
        <Kpi label="Custo por assinante" value={money(f.costPerSubscriberCents)} help="Custo total ÷ pagantes." />
        <Kpi label="Ponto de equilíbrio" value={f.breakEvenSubscribers === null ? <NoData /> : `${f.breakEvenSubscribers} assinantes`} help="Custos fixos ÷ margem por assinante." />
        <Kpi label="Taxas de pagamento" value={formatCents(f.feesCents)} help="Estimativa pelas taxas configuradas em Custos." />
      </div>

      <Section tour="fin-costs" title="Custos por provedor" description="Estimado = calculado pelo uso e pelas taxas configuradas (ou lançado à mão); faturado = valor da fatura real.">
        <AdminTable headers={["Provedor", "Estimado", "Faturado", "Usado no cálculo"]} rows={f.byProvider.map((p) => [p.provider, formatCents(p.estimatedCents), p.billedCents ? formatCents(p.billedCents) : "—", p.billedCents ? "faturado" : "estimado"])} />
        {canManage ? (
          <div className="mt-5">
            <h3 className="mb-3 text-sm font-semibold">Registrar custo</h3>
            <ActionForm action={costEntryAction} submit="Registrar custo" resetOnOk>
              <div className="grid gap-3 sm:grid-cols-3">
                <F label="Mês"><input name="month" type="month" required defaultValue={f.month} className={inputCls} /></F>
                <F label="Provedor"><select name="provider" className={inputCls}>{COST_PROVIDERS.map((p) => <option key={p}>{p}</option>)}</select></F>
                <F label="Natureza"><select name="nature" className={inputCls}><option value="billed">Faturado (fatura real)</option><option value="estimated">Estimado</option></select></F>
                <F label="Valor"><input name="amount" required inputMode="decimal" className={inputCls} placeholder="0,00" /></F>
                <F label="Moeda"><select name="currency" className={inputCls}><option value="BRL">R$</option><option value="USD">US$</option></select></F>
                <F label="Cotação US$→R$ (se US$)"><input name="fx" inputMode="decimal" className={inputCls} placeholder="5,45" /></F>
                <F label="Data da cotação"><input name="fxDate" type="date" className={inputCls} /></F>
                <F label="Origem da cotação"><input name="fxSource" maxLength={80} className={inputCls} placeholder="PTAX Banco Central" /></F>
                <F label="Observação"><input name="note" maxLength={300} className={inputCls} /></F>
              </div>
            </ActionForm>
          </div>
        ) : null}
        {entries.length ? <ul className="mt-4 divide-y divide-border text-xs text-muted">{entries.map((e) => <li key={e.id} className="py-1.5">{e.provider} · {e.nature === "billed" ? "faturado" : "estimado"} · {e.currency === "USD" ? `US$ ${(e.amount_cents / 100).toFixed(2)} @ ${(Number(e.fx_rate_cents) / 100).toFixed(2)} (${e.fx_source}, ${e.fx_date})` : formatCents(Number(e.amount_cents))}{e.note ? ` · ${e.note}` : ""}</li>)}</ul> : null}
      </Section>

      <Section tour="fin-export" title="Relatórios" description="Exportação com dados agregados do negócio.">
        <div className="flex flex-wrap gap-2">
          {(["csv", "xlsx", "pdf"] as const).map((fmt) => (
            <a key={fmt} href={`/super-admin/financeiro/exportar?formato=${fmt}`} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg"><Download className="size-4" />{fmt.toUpperCase()}</a>
          ))}
        </div>
      </Section>

      <Section title="Eventos do provedor de cobrança">
        <AdminTable
          headers={["Quando", "Provedor", "Evento", "Processado", "Erro"]}
          rows={events.map((r) => [new Date(r.created_at).toLocaleString("pt-BR"), r.provider, r.event_type, r.processed_at ? "sim" : "não", r.error ?? "—"])}
          empty="Nenhum evento de cobrança recebido."
        />
      </Section>
    </div>
  );
}

export default function Financeiro() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Finance /></Suspense>;
}
