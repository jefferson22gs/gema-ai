import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { AdminTable } from "@/components/admin/table";
import { Kpi, NoData, Section } from "@/components/admin/ui";
import { Alert } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { auditAdminView } from "@/server/admin/queries";
import { currentRates, monthlyUsage } from "@/server/billing/cost-report";
import { averageUsage, breakEven, projectBusiness, simulateSubscribers, type BusinessAssumptions, type UsageAssumptions } from "@/server/billing/economics";
import { listPublicPlans } from "@/server/billing/plans";
import { requireAdminPermission } from "@/server/session";
import { saveSimulationAction } from "../occ-actions";

export const metadata: Metadata = { title: "Simulador de crescimento" };

/**
 * Simulador do plano único (V7 §11). Premissas vêm da URL (GET) — tudo é PROJEÇÃO. Preço = plano público vigente;
 * taxas = versão atual de "Custos e margem"; uso médio inicial = média medida no mês. Cenários podem ser salvos.
 */
const USAGE: { key: keyof UsageAssumptions; label: string; step: string; max: number }[] = [
  { key: "aiCostUsd", label: "IA por assinante (US$/mês)", step: "0.0001", max: 1000 },
  { key: "whatsappMessages", label: "WhatsApp por assinante/mês", step: "1", max: 100_000 },
  { key: "emails", label: "E-mails por assinante/mês", step: "1", max: 100_000 },
  { key: "bankConnections", label: "Conexões bancárias por assinante", step: "0.01", max: 50 },
  { key: "storageMb", label: "Armazenamento por assinante (MB)", step: "1", max: 1_000_000 },
];
const BIZ: { key: keyof BusinessAssumptions; label: string; reais: boolean; max: number; def: number }[] = [
  { key: "fixedMonthlyCents", label: "Custos fixos mensais (R$)", reais: true, max: 100_000_000, def: 0 },
  { key: "taxPct", label: "Impostos sobre receita (%)", reais: false, max: 100, def: 6 },
  { key: "churnPct", label: "Churn mensal estimado (%)", reais: false, max: 100, def: 5 },
  { key: "cacCents", label: "Custo de aquisição por assinante (R$)", reais: true, max: 10_000_000, def: 0 },
];

function num(v: string | string[] | undefined, fallback: number, max: number): number {
  const raw = Array.isArray(v) ? v[0] : v;
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : fallback;
}

export default async function Simulador({ searchParams }: PageProps<"/super-admin/simulador">) {
  await connection();
  const s = await requireAdminPermission("billing.read");
  await auditAdminView(s.userId, "simulador");
  const [rates, plans, usage, saved] = await Promise.all([
    currentRates(db), db.asService((q) => listPublicPlans(q)), monthlyUsage(db),
    db.asService((q) => q.query<{ id: string; name: string; params: Record<string, number>; created_at: Date }>("select id, name, params, created_at from admin_simulations order by created_at desc limit 20")),
  ]);
  if (!rates) return <Alert tone="warning" title="Custos não configurados">Cadastre as taxas em “Custos e lucratividade” antes de simular.</Alert>;
  const plan = plans.find((p) => p.highlight) ?? plans[0];
  if (!plan) return <Alert tone="warning" title="Nenhum plano público">Publique o plano vigente antes de simular.</Alert>;

  const sp = await searchParams;
  const measured = averageUsage(usage);
  const u = Object.fromEntries(USAGE.map((f) => [f.key, num(sp[f.key], measured[f.key], f.max)])) as unknown as UsageAssumptions;
  const b = Object.fromEntries(BIZ.map((f) => [f.key, f.reais ? Math.round(num(sp[f.key], f.def, f.max) * 100) : num(sp[f.key], f.def, f.max)])) as unknown as BusinessAssumptions;
  const rows = projectBusiness(simulateSubscribers(plan.price_cents, u, rates), b);
  const variable = rows[0].costPerSubscriberCents;
  const be = breakEven(plan.price_cents, variable, b);
  const params = { ...u, ...Object.fromEntries(BIZ.map((f) => [f.key, f.reais ? b[f.key] / 100 : b[f.key]])) };

  return (
    <div className="space-y-6">
      <Alert tone="neutral" title="Projeção">Todos os valores desta tela são simulações com as premissas abaixo. Não são resultados nem previsão de vendas.</Alert>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Preço vigente (banco)" value={`${formatCents(plan.price_cents)}/mês`} help="Plano público oficial; o mesmo do site e do checkout." />
        <Kpi label="Custo variável por assinante" value={formatCents(variable)} help="Uso médio × taxas dos provedores, incluindo taxa de pagamento e infra rateada." />
        <Kpi label="Margem por assinante" value={formatCents(plan.price_cents - variable)} tone={plan.price_cents - variable < 0 ? "danger" : undefined} help="Preço − custo variável (antes de impostos, fixos e aquisição)." />
        <Kpi label="Ponto de equilíbrio" value={be === null ? <NoData /> : `${be.toLocaleString("pt-BR")} assinantes`} help="Assinantes para cobrir custos fixos, impostos e reposição por churn." />
      </div>

      <Section title="Premissas" description={`Uso inicial = média medida neste mês em ${usage.length} workspace(s). Taxas: versão #${rates.id} de Custos.`}>
        <form method="get" data-tour="sim-form" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {USAGE.map((f) => <F key={f.key} label={f.label}><input name={f.key} type="number" inputMode="decimal" min={0} max={f.max} step={f.step} defaultValue={u[f.key]} className={`${inputCls} tabular-nums`} /></F>)}
          {BIZ.map((f) => <F key={f.key} label={f.label}><input name={f.key} type="number" inputMode="decimal" min={0} max={f.max} step="0.01" defaultValue={f.reais ? b[f.key] / 100 : b[f.key]} className={`${inputCls} tabular-nums`} /></F>)}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
            <button type="submit" className="h-9 rounded-lg bg-gold px-4 text-sm font-medium text-on-gold">Recalcular</button>
            <Link href="/super-admin/simulador" className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm text-muted hover:text-fg">Voltar à média medida</Link>
          </div>
        </form>
      </Section>

      <Section tour="sim-table" title="Cenários de 100 a 100.000 assinantes pagantes" description="Custo linear (sem ganho de escala presumido).">
        <AdminTable
          headers={["Assinantes", "Receita/mês", "Receita anual", "Custos variáveis", "Impostos", "Fixos", "Aquisição (churn)", "Resultado/mês"]}
          rows={rows.map((r) => [
            r.subscribers.toLocaleString("pt-BR"), formatCents(r.revenueCents), formatCents(r.annualRevenueCents), formatCents(r.costCents), formatCents(r.taxCents),
            formatCents(r.fixedCents), formatCents(r.acquisitionCents), <span key="r" className={r.resultCents < 0 ? "text-danger" : "text-success"}>{formatCents(r.resultCents)}</span>,
          ])}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section tour="sim-save" title="Salvar este cenário">
          <ActionForm action={saveSimulationAction} submit="Salvar cenário" resetOnOk>
            <input type="hidden" name="params" value={JSON.stringify(params)} />
            <F label="Nome do cenário"><input name="name" required minLength={2} maxLength={80} className={inputCls} placeholder="ex.: lançamento com CAC R$ 30" /></F>
          </ActionForm>
        </Section>
        <Section title="Cenários salvos">
          {saved.length ? <ul className="divide-y divide-border text-sm">{saved.map((x) => <li key={x.id} className="flex justify-between gap-2 py-2"><Link className="hover:underline" href={`/super-admin/simulador?${new URLSearchParams(Object.fromEntries(Object.entries(x.params).map(([k, v]) => [k, String(v)])))}`}>{x.name}</Link><span className="text-xs text-subtle">{new Date(x.created_at).toLocaleDateString("pt-BR")}</span></li>)}</ul>
            : <p className="text-sm text-subtle">Nenhum cenário salvo.</p>}
        </Section>
      </div>
    </div>
  );
}
