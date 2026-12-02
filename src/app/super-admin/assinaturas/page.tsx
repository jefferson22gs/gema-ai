import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { EmptyHint, Kpi, Section, TabNav } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { priceHistory, priceImpact, subscriptionsView, SUB_TABS, type SubTab } from "@/server/admin/operations";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { listPublicPlans } from "@/server/billing/plans";
import { requireAdminPermission } from "@/server/session";
import { priceAction } from "../occ-actions";
import { mpSandbox } from "@/server/billing/mercadopago";
import { startMpTest } from "./mp-action";

export const metadata: Metadata = { title: "Assinaturas" };
const TABS: [SubTab, string][] = [["ativas", "Ativas"], ["testes", "Períodos de teste"], ["pagamentos", "Pagamentos"], ["inadimplencia", "Inadimplência"], ["cortesias", "Cortesias"], ["cancelamentos", "Cancelamentos"]];
const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("pt-BR") : "—");

async function Content({ tab }: { tab: SubTab }) {
  const s = await requireAdminPermission("billing.read");
  await auditAdminView(s.userId, `assinaturas:${tab}`);
  const [v, plans, history] = await Promise.all([subscriptionsView(db, tab), db.asService((q) => listPublicPlans(q)), priceHistory(db)]);
  const plan = plans.find((p) => p.highlight) ?? plans[0];
  const impact = plan ? await priceImpact(db, plan.id, plan.price_cents) : null;
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "billing.manage");
  return (
    <div className="space-y-6">
      <div data-tour="subs-summary" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Ativas (pagas)" value={v.summary.active} help="Assinaturas com pagamento em dia." />
        <Kpi label="Em teste" value={v.summary.trialing} help="Contas no período de teste." />
        <Kpi label="Inadimplentes" value={v.summary.past_due} tone={v.summary.past_due ? "warning" : undefined} help="Cobrança vencida, em carência." />
        <Kpi label="Cortesias ativas" value={v.summary.comp} help="Acesso concedido sem cobrança pela administração." />
        <Kpi label="MRR" value={formatCents(Number(v.summary.mrr))} help="Preço mensal × assinaturas ativas." />
      </div>

      {s.adminRole === 'super_admin' ? <Section title="Mercado Pago · homologação" description="Teste isolado do Asaas. Não libera acesso pago nem recebe dinheiro real.">
        {mpSandbox() ? <form action={startMpTest} className="grid gap-3">
          <label>E-mail do comprador de teste <input name="payer" type="email" required className="rounded border border-border bg-bg p-2" /></label>
          <label><input name="confirm" type="checkbox" required /> Confirmo a abertura de uma assinatura mensal de teste pelo preço vigente do plano.</label>
          <button className="justify-self-start rounded bg-gold px-3 py-2 text-on-gold">Abrir checkout de teste</button>
        </form> : <p>Não configurado. Cadastre as credenciais de teste no servidor para habilitar.</p>}
      </Section> : null}
      <TabNav tour="subs-tabs" tabs={TABS} current={tab} base="/super-admin/assinaturas" />
      {tab === "pagamentos" ? (
        <Section tour="subs-table" title="Pagamentos de assinatura" description="Fonte: operações registradas pelo Asaas (sandbox até a homologação).">
          {v.payments.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="text-left text-xs text-subtle">{["Titular", "Vencimento", "Método", "Situação", "Valor"].map((h) => <th key={h} className="pb-2 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">
                  {v.payments.map((p, i) => (
                    <tr key={i}>
                      <td className="py-2">{p.user_id ? <Link href={`/super-admin/clientes/${p.user_id}`} className="hover:underline">{p.owner}</Link> : p.owner}</td>
                      <td>{fmt(p.due_date)}</td><td>{p.method}</td><td>{p.status}</td><td className="tabular-nums">{formatCents(p.amount_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyHint title="Nenhum pagamento ainda">Os pagamentos aparecem depois que o checkout Asaas for configurado e o primeiro cliente contratar.</EmptyHint>}
        </Section>
      ) : (
        <Section tour="subs-table" title={TABS.find(([k]) => k === tab)?.[1] ?? ""}>
          {tab === "testes" ? <p data-tour="subs-trials" className="mb-3 text-xs text-muted">Contas em período de teste e a data em que o teste termina. Para estender, abra o cliente.</p> : null}
          {v.subs.length ? (
            <ul className="divide-y divide-border text-sm">
              {v.subs.map((x) => (
                <li key={x.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <Link href={`/super-admin/clientes/${x.user_id}`} className="font-medium hover:underline">{x.name ?? "Sem nome"} <span className="font-normal text-subtle">{x.email}</span></Link>
                  <span className="text-xs text-muted">
                    {tab === "testes" ? `teste até ${fmt(x.trial_ends_at)}` : tab === "cortesias" ? `cortesia até ${fmt(x.comp_until)}` : tab === "inadimplencia" ? `carência até ${fmt(x.grace_until)}` : `renova em ${fmt(x.current_period_end)}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <EmptyHint title="Nada aqui">Nenhuma assinatura nesta situação.</EmptyHint>}
        </Section>
      )}

      {plan ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title="Configuração comercial do plano único" description="Preço, teste, limites e recursos ficam em Plano e cupons." action={<Link href="/super-admin/planos" className="text-xs text-gold hover:underline">Abrir plano →</Link>}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-subtle">Plano</dt><dd>{plan.name}</dd>
              <dt className="text-subtle">Preço vigente</dt><dd>{formatCents(plan.price_cents)}/mês</dd>
              <dt className="text-subtle">Periodicidade</dt><dd>Mensal, sem fidelidade</dd>
              <dt className="text-subtle">Teste</dt><dd>{plan.trial_days} dias, sem cartão</dd>
              <dt className="text-subtle">Cancelamento</dt><dd>A qualquer momento; acesso até o fim do período pago</dd>
            </dl>
          </Section>
          <Section title="Alterar preço (versionado)" description="Vale só para novas assinaturas. Contratos existentes não mudam e nada é cobrado retroativamente.">
            {impact ? <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">Impacto: {impact.activeUnchanged} assinatura(s) ativa(s) mantêm o preço atual; {impact.trialingAffected} conta(s) em teste contratariam pelo novo valor. {impact.note}</p> : null}
            {canManage ? (
              <ActionForm action={priceAction} submit="Registrar nova versão de preço" confirm="Mudança de preço é sensível.">
                <input type="hidden" name="plan" value={plan.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <F label="Novo preço (R$)"><input name="price" required inputMode="decimal" placeholder="21,90" className={inputCls} /></F>
                  <F label="Vigência" hint="Vazio = agora"><input name="effective" type="date" className={inputCls} /></F>
                </div>
                <F label="Motivo"><input name="note" required minLength={10} maxLength={300} className={inputCls} /></F>
              </ActionForm>
            ) : <p className="text-sm text-subtle">Seu perfil só consulta.</p>}
            <h3 className="mt-5 text-xs font-semibold text-muted">Histórico de versões</h3>
            <ul className="mt-2 divide-y divide-border text-sm">
              {history.map((h) => <li key={h.id} className="flex justify-between gap-2 py-2"><span>{formatCents(h.price_cents)} · desde {fmt(h.effective_from)}</span><span className="truncate text-xs text-subtle">{h.note}</span></li>)}
            </ul>
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export default async function Assinaturas({ searchParams }: PageProps<"/super-admin/assinaturas">) {
  const sp = await searchParams;
  const tab = (SUB_TABS as readonly string[]).includes(String(sp.aba)) ? (sp.aba as SubTab) : "ativas";
  return <Suspense key={tab} fallback={<Skeleton className="h-96" />}><Content tab={tab} /></Suspense>;
}
