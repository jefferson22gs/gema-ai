import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  Activity, ArrowRight, Bot, Building2, CalendarPlus, CreditCard, Gift, GraduationCap, LayoutTemplate, Mail, MessageCircle, Plug, Search, ShieldCheck, Wallet,
} from "lucide-react";
import { EmptyHint, Kpi, MiniBars, NoData, Section, StateBadge, type ServiceState } from "@/components/admin/ui";
import { Alert, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { integrationConfig } from "@/lib/env";
import { formatCents } from "@/lib/money";
import { systemHealth } from "@/server/admin/control";
import { attentionItems, executiveSummary, PERIODS, type Period } from "@/server/admin/executive";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { setAlertStateAction } from "./actions";

export const metadata: Metadata = { title: "Visão geral" };

const PERIOD_LABEL: Record<Period, string> = { hoje: "Hoje", "7d": "7 dias", "30d": "30 dias", mes: "Este mês", mes_anterior: "Mês anterior", "12m": "12 meses" };
const pct = (v: number | null) => (v === null ? <NoData /> : `${v.toLocaleString("pt-BR")}%`);

async function Overview({ period }: { period: Period }) {
  const s = await requireAdminPermission("overview.read");
  await auditAdminView(s.userId, "overview");
  const [m, health, attention] = await Promise.all([executiveSummary(db, period), systemHealth(db), attentionItems(db)]);
  const cfg = new Map(integrationConfig().map((c) => [c.key, c.configured]));
  const h = new Map(health.map((x) => [x.key, x]));
  const svc = (key: string, label: string, href: string, state: ServiceState, detail: string) => ({ key, label, href, state, detail });
  const services = [
    svc("whatsapp", "WhatsApp", "/super-admin/whatsapp", cfg.get("baileys_whaileys") || cfg.get("meta_cloud") ? "validation" : "not_configured", cfg.get("baileys_whaileys") ? "instância configurada; ver conexão" : "número central não configurado"),
    svc("gemini", "Gemini", "/super-admin/ia", !cfg.get("gemini") ? "not_configured" : h.get("ai")?.status === "degraded" ? "degraded" : "ok", h.get("ai")?.detail ?? "—"),
    svc("pluggy", "Open Finance", "/super-admin/integracoes/open-finance", cfg.get("pluggy") ? "sandbox" : "not_configured", cfg.get("pluggy") ? "credenciais definidas" : "sem credenciais"),
    svc("asaas", "Asaas", "/super-admin/integracoes", cfg.get("billing") ? "sandbox" : "not_configured", cfg.get("billing") ? "credenciais definidas" : "sem credenciais"),
    svc("email", "E-mail", "/super-admin/emails", cfg.get("resend") || cfg.get("brevo") ? "validation" : "not_configured", cfg.get("resend") ? "Resend configurado" : "sem provedor"),
    svc("db", "Banco de dados", "/super-admin/monitoramento", (h.get("database")?.status ?? "unknown") as ServiceState, h.get("database")?.detail ?? "—"),
    svc("workers", "Filas e workers", "/super-admin/monitoramento", (h.get("jobs")?.status ?? "unknown") as ServiceState, h.get("jobs")?.detail ?? "—"),
    svc("automations", "Notificações", "/super-admin/monitoramento", (h.get("outbox")?.status ?? "unknown") as ServiceState, h.get("outbox")?.detail ?? "—"),
  ];
  const noPaying = m.activeSubscribers === 0 && m.receivedCents === 0;
  const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
  const hasHistory = m.monthly.some((x) => x.signups || x.conversions || x.receivedCents);

  return (
    <div className="space-y-6">
      {noPaying ? (
        <Alert tone="neutral" title="Ainda não há assinantes pagantes">
          Os indicadores de receita começam a aparecer com a primeira assinatura paga. Para chegar lá, siga o checklist <Link href="/super-admin/academy" className="underline">Preparando a plataforma para começar a vender</Link>.
        </Alert>
      ) : null}

      <div data-tour="exec-summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi tour="exec-revenue" label="Receita recorrente (MRR)" value={formatCents(m.mrrCents)} hint={`ARR ${formatCents(m.mrrCents * 12)}`} help="Soma do preço mensal das assinaturas pagas ativas (anual dividido por 12). Teste e cortesia não entram." />
        <Kpi label="Assinantes ativos" value={m.activeSubscribers} hint={m.compActive ? `+ ${m.compActive} em cortesia` : undefined} help="Assinaturas com status ativo (pagas). Contas em cortesia aparecem separadas." />
        <Kpi label="Clientes em teste" value={m.trialing} help="Contas no período de teste ainda vigente." />
        <Kpi label="Novos cadastros" value={m.signups} hint={m.period.label} help="Contas de pessoa criadas no período (um cadastro pode ter vários workspaces)." />
        <Kpi label="Conversão" value={pct(m.conversionPct)} hint={`${m.conversions} assinatura(s) paga(s)`} help="Assinaturas pagas iniciadas no período ÷ cadastros do período. Sem cadastros, fica sem dados." />
        <Kpi label="Cancelamentos" value={m.cancellations} hint={m.churnPct === null ? "churn sem base" : `churn ${m.churnPct.toLocaleString("pt-BR")}%`} tone={m.cancellations ? "warning" : undefined} help="Eventos de cancelamento recebidos do provedor de pagamento no período; churn = cancelamentos ÷ assinaturas existentes no início." />
        <Kpi label="Receita recebida" value={formatCents(m.receivedCents)} hint={m.period.label} help="Pagamentos de assinatura confirmados no período (antes de taxas)." />
        <Kpi label="Pagamento pendente" value={m.pastDue} tone={m.pastDue ? "warning" : undefined} help="Assinaturas com cobrança vencida em carência. A margem detalhada está em Custos e lucratividade." />
      </div>
      <p className="text-xs text-subtle">
        Base atual: {m.usersTotal} usuário(s) (pessoas com login) · {m.workspacesTotal} workspace(s) (espaços pessoais, família e empresa; um usuário pode ter vários) · custo de IA no período US$ {m.aiCostUsd.toFixed(2)}.
      </p>

      <div className="grid gap-6 xl:grid-cols-3">
        <Section tour="exec-chart" title="Desempenho comercial (12 meses)" description="Dados reais por mês. Nada é projetado aqui." action={<Link href="/super-admin/financeiro" className="text-xs text-gold hover:underline">Financeiro SaaS →</Link>}>
          {hasHistory ? (
            <div className="grid gap-6 md:grid-cols-2">
              <div><p className="mb-3 text-xs font-medium text-muted">Cadastros por mês</p><MiniBars label="Cadastros por mês" rows={m.monthly.map((x) => ({ label: monthLabel(x.month), value: x.signups }))} /></div>
              <div><p className="mb-3 text-xs font-medium text-muted">Receita recebida por mês</p><MiniBars label="Receita recebida por mês" format={(n) => formatCents(n)} rows={m.monthly.map((x) => ({ label: monthLabel(x.month), value: x.receivedCents }))} /></div>
            </div>
          ) : <EmptyHint title="Ainda sem histórico">Os gráficos aparecem com os primeiros cadastros e pagamentos. Nenhum número é inventado.</EmptyHint>}
        </Section>
        <Section title="Origem dos cadastros" description={m.period.label}>
          {m.origins.length ? <MiniBars label="Cadastros por origem" rows={m.origins.map((o) => ({ label: o.source.slice(0, 12), value: o.signups }))} /> : <EmptyHint title="Sem cadastros no período">Links com UTM e de afiliados passam a aparecer aqui.</EmptyHint>}
        </Section>
      </div>

      <Section tour="health-grid" title="Saúde operacional" description="Situação de cada serviço essencial. Clique para abrir.">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {services.map((x) => (
            <li key={x.key}>
              <Link href={x.href} className="flex h-full flex-col gap-2 rounded-xl border border-border p-3 hover:bg-surface-2">
                <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-fg">{x.label}</span><StateBadge state={x.state} /></span>
                <span className="line-clamp-2 text-xs text-muted">{x.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="atencao" tour="attention" title="Central de atenção" description="Somente o que pede ação. Rejeição de webhook por assinatura inválida isolada é a segurança funcionando e não aparece aqui.">
        {attention.length ? (
          <ul className="divide-y divide-border">
            {attention.map((a) => (
              <li key={a.key} className="grid gap-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[1fr_auto]">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                    <StateBadge state={a.severity === "critical" ? "down" : a.severity === "warning" ? "degraded" : "unknown"} label={a.severity === "critical" ? "Crítico" : a.severity === "warning" ? "Atenção" : "Informativo"} />
                    {a.title}
                    {a.status === "acknowledged" ? <span className="text-xs font-normal text-subtle">· em análise</span> : null}
                  </p>
                  <dl className="mt-2 grid gap-1 text-xs text-muted sm:grid-cols-[auto_1fr] sm:gap-x-3">
                    <dt className="text-subtle">Impacto</dt><dd>{a.impact}</dd>
                    <dt className="text-subtle">Motivo</dt><dd>{a.reason}</dd>
                    <dt className="text-subtle">Recomendação</dt><dd>{a.recommendation}</dd>
                    <dt className="text-subtle">Detectado</dt><dd>{new Date(a.detectedAt).toLocaleString("pt-BR")}</dd>
                  </dl>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  <Link href={a.href} className="inline-flex h-8 items-center gap-1 rounded-lg bg-gold px-3 text-xs font-medium text-on-gold">Investigar<ArrowRight className="size-3.5" /></Link>
                  {s.adminRole === "super_admin" || s.adminRole === "admin" || s.adminRole === "technical" ? (
                    <>
                      {a.status !== "acknowledged" ? <AlertButton k={a.key} status="acknowledged" label="Em análise" /> : null}
                      <AlertButton k={a.key} status="resolved" label="Resolvido" />
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : <EmptyHint title="Nada exige ação agora">Quando algo precisar de você (falha de pagamento, fila travada, integração caída), aparece aqui com a recomendação.</EmptyHint>}
      </Section>

      <Section tour="quick-actions" title="Ações rápidas">
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ["/super-admin/clientes", Search, "Gerenciar cliente", "Buscar, abrir perfil e agir"],
            ["/super-admin/clientes?filtro=teste", CalendarPlus, "Estender teste", "Clientes em período de teste"],
            ["/super-admin/clientes?filtro=todos", Gift, "Conceder cortesia", "Abra o cliente → Cortesia"],
            ["/super-admin/integracoes", Plug, "Configurar integração", "Status e instruções"],
            ["/super-admin/whatsapp?aba=conexao", MessageCircle, "Gerenciar WhatsApp", "Conexão do número central"],
            ["/super-admin/ia/prompts", Bot, "Configurar agentes", "Orientações e playground"],
            ["/super-admin/site", LayoutTemplate, "Editar landing page", "Textos, seções e SEO"],
            ["/super-admin/auditoria", ShieldCheck, "Consultar auditoria", "Ações administrativas"],
            ["/super-admin/academy", GraduationCap, "Iniciar treinamento", "Trilhas e tours"],
            ["/super-admin/assinaturas", CreditCard, "Assinaturas", "Pagamentos e inadimplência"],
            ["/super-admin/emails", Mail, "E-mails", "Provedores e templates"],
            ["/super-admin/monitoramento", Activity, "Monitoramento", "Saúde e filas"],
          ].map(([href, Icon, title, desc]) => {
            const I = Icon as typeof Wallet;
            return (
              <li key={href as string}>
                <Link href={href as string} className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-surface-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gold-soft text-gold"><I className="size-4" aria-hidden /></span>
                  <span className="min-w-0"><span className="block text-sm font-medium text-fg">{title as string}</span><span className="block truncate text-xs text-muted">{desc as string}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>
      <p className="flex items-center gap-1.5 text-xs text-subtle"><Building2 className="size-3.5" aria-hidden />Indicadores do negócio App Assessor (Código Base). Dados financeiros dos assinantes nunca entram nestes números.</p>
    </div>
  );
}

function AlertButton({ k, status, label }: { k: string; status: string; label: string }) {
  return (
    <form action={setAlertStateAction}>
      <input type="hidden" name="key" value={k} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs text-muted hover:text-fg">{label}</button>
    </form>
  );
}

export default async function SuperAdminHome({ searchParams }: PageProps<"/super-admin">) {
  const sp = await searchParams;
  const period = (PERIODS as readonly string[]).includes(String(sp.periodo)) ? (sp.periodo as Period) : "30d";
  return (
    <>
      {sp["sem-permissao"] ? <div className="mb-4"><Alert tone="warning" title="Sem permissão">Seu perfil administrativo não tem acesso àquela tela. Peça ao Owner para ajustar seu papel.</Alert></div> : null}
      <nav aria-label="Período" data-tour="period-filter" className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1">
        {PERIODS.map((p) => (
          <Link key={p} href={`/super-admin?periodo=${p}`} aria-current={period === p ? "page" : undefined}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm ${period === p ? "bg-gold-soft font-medium text-fg" : "text-muted hover:text-fg"}`}>{PERIOD_LABEL[p]}</Link>
        ))}
      </nav>
      <Suspense key={period} fallback={<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}>
        <Overview period={period} />
      </Suspense>
    </>
  );
}
