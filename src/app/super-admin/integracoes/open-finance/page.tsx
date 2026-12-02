import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyHint, Kpi, Section, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { openFinanceOverview } from "@/server/admin/operations";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";

export const metadata: Metadata = { title: "Open Finance" };
const STATUS: Record<string, string> = { connecting: "Conectando", syncing: "Sincronizando", updated: "Atualizada", outdated: "Desatualizada", error: "Com erro", consent_expired: "Consentimento expirado", revoked: "Revogada" };

async function OpenFinance() {
  const s = await requireAdminPermission("integrations.read");
  await auditAdminView(s.userId, "open-finance");
  const v = await openFinanceOverview(db);
  const configured = Boolean(env.pluggyClientId() && env.pluggyClientSecret());
  const webhook = Boolean(env.pluggyWebhookSecret());
  const total = v.byStatus.reduce((t, x) => t + x.n, 0);
  const count = (k: string) => v.byStatus.find((x) => x.status === k)?.n ?? 0;
  return (
    <div className="space-y-6">
      <Section tour="of-status" title="Provedor: Pluggy (somente leitura)" description="O App Assessor nunca recebe senha bancária nem faz pagamentos. O Super Admin vê só metadados — nunca extratos, saldos ou transações.">
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-subtle">Credenciais</dt><dd className="mt-1"><StateBadge state={configured ? "ok" : "not_configured"} label={configured ? "Configuradas" : "Não configuradas"} /></dd></div>
          <div><dt className="text-xs text-subtle">Webhook</dt><dd className="mt-1"><StateBadge state={webhook ? "ok" : "not_configured"} label={webhook ? "Segredo definido" : "Sem segredo (avisos recusados)"} /></dd></div>
          <div><dt className="text-xs text-subtle">Ambiente</dt><dd className="mt-1"><StateBadge state="sandbox" label={env.pluggyIncludeSandbox() ? "Sandbox visível aos clientes" : "Produção (bancos reais exigem contrato)"} /></dd></div>
          <div><dt className="text-xs text-subtle">Webhooks (7 dias)</dt><dd className="mt-1 text-muted">{v.webhooks.total} recebidos · {v.webhooks.rejected} recusados · {v.webhooks.failed} com falha</dd></div>
        </dl>
        {!webhook ? <p className="mt-4 rounded-lg bg-warning-soft px-3 py-2 text-sm">Falta o segredo do webhook: no painel da Pluggy, Applications → Configure → Webhooks, URL <code>https://appassessor.com.br/api/webhooks/pluggy</code>, evento “All”; o segredo vai na variável PLUGGY_WEBHOOK_SECRET do servidor.</p> : null}
      </Section>
      <div data-tour="of-connections" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Conexões" value={total} help="Todas as conexões já criadas pelos clientes." />
        <Kpi label="Atualizadas" value={count("updated")} help="Sincronizadas com sucesso." />
        <Kpi label="Com erro" value={count("error")} tone={count("error") ? "warning" : undefined} help="Falha na última sincronização." />
        <Kpi label="Consentimento expirado" value={count("consent_expired")} help="O titular precisa reconectar." />
        <Kpi label="Expiram em 15 dias" value={v.consentsExpiring} help="Consentimentos próximos do vencimento." />
      </div>
      <Section tour="of-institutions" title="Instituições" description="Sem dados financeiros: só contagens e última sincronização.">
        {v.institutions.length ? (
          <ul className="divide-y divide-border text-sm">{v.institutions.map((i) => <li key={i.institution_name} className="flex flex-wrap justify-between gap-2 py-2"><span>{i.institution_name}</span><span className="text-xs text-muted">{i.n} conexão(ões) · {i.errors} com problema · última sincronização {i.last_sync ? new Date(i.last_sync).toLocaleString("pt-BR") : "—"}</span></li>)}</ul>
        ) : <EmptyHint title="Nenhuma conexão ainda">Quando os clientes conectarem bancos, as instituições aparecem aqui.</EmptyHint>}
        {v.byStatus.length ? <p className="mt-4 text-xs text-subtle">Por situação: {v.byStatus.map((x) => `${STATUS[x.status] ?? x.status} ${x.n}`).join(" · ")}</p> : null}
      </Section>
    </div>
  );
}

export default function OpenFinancePage() {
  return <Suspense fallback={<Skeleton className="h-96" />}><OpenFinance /></Suspense>;
}
