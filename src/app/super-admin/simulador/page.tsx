import { AdminTable } from "@/components/admin/table";
import { Alert, Card, CardBody, CardHeader, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { auditAdminView } from "@/server/admin/queries";
import { currentRates, monthlyUsage } from "@/server/billing/cost-report";
import { averageUsage, simulateSubscribers, type UsageAssumptions } from "@/server/billing/economics";
import { listPublicPlans } from "@/server/billing/plans";
import { requirePlatformAdmin } from "@/server/session";

/**
 * Simulador financeiro do plano único (Super Admin). Somente leitura: as premissas vêm da URL (formulário GET) e nada
 * é gravado. Preço = plano público vigente no banco; taxas = versão atual de "Custos e margem"; uso médio inicial =
 * média medida no mês corrente. Estimativa gerencial — não é projeção de vendas nem contabilidade.
 */
const FIELDS: { key: keyof UsageAssumptions; label: string; step: string; max: number }[] = [
  { key: "aiCostUsd", label: "Custo de IA por assinante (US$/mês)", step: "0.0001", max: 1000 },
  { key: "whatsappMessages", label: "Mensagens de WhatsApp por assinante/mês", step: "1", max: 100_000 },
  { key: "emails", label: "E-mails por assinante/mês", step: "1", max: 100_000 },
  { key: "bankConnections", label: "Conexões bancárias por assinante", step: "0.01", max: 50 },
  { key: "storageMb", label: "Armazenamento por assinante (MB)", step: "1", max: 1_000_000 },
];

function readNumber(v: string | string[] | undefined, fallback: number, max: number): number {
  const raw = Array.isArray(v) ? v[0] : v;
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : fallback;
}

export default async function Simulador({ searchParams }: PageProps<"/super-admin/simulador">) {
  const s = await requirePlatformAdmin();
  await auditAdminView(s.userId, "simulador");
  const [rates, plans, usage] = await Promise.all([
    currentRates(db),
    db.asService((q) => listPublicPlans(q)),
    monthlyUsage(db),
  ]);
  if (!rates) return <Alert tone="warning" title="Custos não configurados">Cadastre as taxas em “Custos e margem” antes de simular.</Alert>;
  const plan = plans.find((p) => p.highlight) ?? plans[0];
  if (!plan) return <Alert tone="warning" title="Nenhum plano público">Publique o plano vigente em “Planos” antes de simular.</Alert>;

  const sp = await searchParams;
  const measured = averageUsage(usage);
  const assumptions = Object.fromEntries(FIELDS.map((f) => [f.key, readNumber(sp[f.key], measured[f.key], f.max)])) as unknown as UsageAssumptions;
  const rows = simulateSubscribers(plan.price_cents, assumptions, rates);
  const one = rows[0];
  const perSubMargin = plan.price_cents - one.costPerSubscriberCents;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {([
          ["Preço vigente (banco)", `${formatCents(plan.price_cents)}/mês · ${plan.name}`],
          ["Custo estimado por assinante", formatCents(one.costPerSubscriberCents)],
          ["Margem por assinante", formatCents(perSubMargin)],
        ] as const).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-border bg-surface p-4">
            <p className="text-xs text-subtle">{k}</p>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${k === "Margem por assinante" && perSubMargin < 0 ? "text-danger" : ""}`}>{v}</p>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader
          title="Premissas de uso médio"
          description={`Valores iniciais = média medida neste mês em ${usage.length} workspace(s). Taxas dos provedores: versão #${rates.id} de “Custos e margem”. Nada é gravado.`}
        />
        <CardBody>
          <form method="get" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {FIELDS.map((f) => (
              <label key={f.key} className="grid gap-1 text-sm">
                <span className="text-muted">{f.label}</span>
                <input
                  name={f.key} type="number" inputMode="decimal" min={0} max={f.max} step={f.step} defaultValue={assumptions[f.key]}
                  className="h-10 rounded-lg border border-border bg-bg px-3 tabular-nums"
                />
              </label>
            ))}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
              <button type="submit" className={buttonVariants({ variant: "primary" })}>Recalcular</button>
              <a href="/super-admin/simulador" className={buttonVariants({ variant: "secondary" })}>Voltar à média medida</a>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Cenários de 100 a 100.000 assinantes pagantes" description="Custo linear (sem ganho de escala presumido). Trials não geram receita e não entram aqui." />
        <CardBody>
          <AdminTable
            headers={["Assinantes", "Receita/mês", "Custo/mês", "Margem/mês", "Margem %", "IA", "WhatsApp", "Pagamento", "Infra fixa"]}
            rows={rows.map((r) => [
              r.subscribers.toLocaleString("pt-BR"), formatCents(r.revenueCents), formatCents(r.costCents),
              <span key="m" className={r.marginCents < 0 ? "text-danger" : ""}>{formatCents(r.marginCents)}</span>,
              r.marginPct === null ? "—" : `${r.marginPct.toLocaleString("pt-BR")}%`,
              formatCents(r.breakdown.ai), formatCents(r.breakdown.whatsapp), formatCents(r.breakdown.payment), formatCents(r.breakdown.fixed),
            ])}
          />
        </CardBody>
      </Card>
    </div>
  );
}
