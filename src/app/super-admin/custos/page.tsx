import { CostRatesForm } from "@/components/admin/cost-rates-form";
import { AdminTable } from "@/components/admin/table";
import { Alert, Badge, Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { auditAdminView } from "@/server/admin/queries";
import { costReport } from "@/server/billing/cost-report";
import { requireAdminPermission } from "@/server/session";

export default async function Custos() {
  const s = await requireAdminPermission("billing.read");
  await auditAdminView(s.userId, "custos");
  const report = await costReport(db);
  if (!report) return <Alert tone="warning" title="Custos não configurados">Nenhuma configuração de custos encontrada.</Alert>;
  const pct = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("pt-BR")}%`);
  return (
    <div className="space-y-6">
      <div data-tour="costs-summary" className="grid gap-3 sm:grid-cols-3">
        {([["Receita do mês", report.total.revenue], ["Custo estimado", report.total.cost], ["Margem estimada", report.total.margin]] as const).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-border bg-surface p-4">
            <p className="text-xs text-subtle">{k}</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${v < 0 ? "text-danger" : ""}`}>{formatCents(v)}</p>
          </div>
        ))}
      </div>
      <Card>
        <CardHeader title="Por plano (mês corrente)" description="Receita reconhecida só de assinaturas ativas (anual rateado). Trials entram com custo e receita zero." />
        <CardBody>
          <AdminTable
            headers={["Plano", "Workspaces", "Receita", "Custo", "Margem", "Margem %"]}
            rows={report.plans.map((p) => [p.planId, p.workspaces, formatCents(p.revenueCents), formatCents(p.costCents), formatCents(p.marginCents), pct(p.marginPct)])}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Clientes em alerta" description="Só identificador e agregados; nenhum dado pessoal ou conteúdo do cliente." />
        <CardBody>
          <AdminTable
            headers={["Workspace", "Plano", "Receita", "Custo", "Maior custo", "Alertas"]}
            rows={report.flagged.map((f) => {
              const top = Object.entries(f.breakdown).sort((a, b) => b[1] - a[1])[0];
              return [f.workspaceId.slice(0, 8), f.planId, formatCents(f.revenueCents), formatCents(f.costCents), `${top[0]} ${formatCents(top[1])}`,
                <span key="a" className="flex flex-wrap gap-1">{f.alerts.map((a) => <Badge key={a.code} tone={a.code === "negative_margin" ? "danger" : "warning"}>{a.message}</Badge>)}</span>];
            })}
            empty="Nenhum cliente fora da política de margem."
          />
        </CardBody>
      </Card>
      <Card data-tour="costs-rates">
        <CardHeader title="Custos dos provedores" description="Cada salvamento cria uma versão (histórico auditado). Confirme os valores com as faturas reais." />
        <CardBody><CostRatesForm v={report.rates} /></CardBody>
      </Card>
    </div>
  );
}
