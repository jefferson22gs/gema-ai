import type { Database } from "@/lib/db/types";

export const PERIODS = ["hoje", "7d", "30d", "mes", "mes_anterior", "12m"] as const;
export type Period = (typeof PERIODS)[number];

export function periodRange(period: Period, now = new Date()): { from: Date; to: Date; label: string } {
  const to = new Date(now);
  const day = 86_400_000;
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  switch (period) {
    case "hoje": return { from: startOfDay, to, label: "Hoje" };
    case "7d": return { from: new Date(now.getTime() - 7 * day), to, label: "Últimos 7 dias" };
    case "mes": return { from: startOfMonth, to, label: "Este mês" };
    case "mes_anterior": return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), to: startOfMonth, label: "Mês anterior" };
    case "12m": return { from: new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate())), to, label: "Últimos 12 meses" };
    default: return { from: new Date(now.getTime() - 30 * day), to, label: "Últimos 30 dias" };
  }
}

/** null = sem base suficiente para calcular (exibir "sem dados", nunca 0). */
export function ratio(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

export interface ExecutiveSummary {
  period: { from: Date; to: Date; label: string };
  mrrCents: number;
  activeSubscribers: number;
  trialing: number;
  signups: number;
  conversions: number;
  conversionPct: number | null;
  cancellations: number;
  churnPct: number | null;
  receivedCents: number;
  pastDue: number;
  usersTotal: number;
  workspacesTotal: number;
  compActive: number;
  suspended: number;
  aiCostUsd: number;
  monthly: { month: string; signups: number; conversions: number; cancellations: number; receivedCents: number }[];
  origins: { source: string; signups: number }[];
}

/**
 * Indicadores executivos com definição explícita:
 * - usuário = conta de pessoa (auth); workspace = espaço (pessoal, família, empresa); cliente = usuário com workspace pessoal;
 * - assinante ativo = assinatura `active` do plano pago, sem contar cortesia; em teste = `trialing` ainda vigente;
 * - MRR = soma do preço mensal das assinaturas ativas (anual rateado por 12); cortesia não gera receita;
 * - receita recebida = pagamentos `paid` de assinatura no período; conversão = assinaturas pagas criadas no período ÷ cadastros.
 */
export async function executiveSummary(db: Database, period: Period, now = new Date()): Promise<ExecutiveSummary> {
  const range = periodRange(period, now);
  return db.asService(async (q) => {
    const [r] = await q.query<{
      mrr: number; active: number; trialing: number; signups: number; conversions: number; cancellations: number; received: number;
      past_due: number; users: number; workspaces: number; comp: number; suspended: number; ai_cost: number; active_start: number;
    }>(
      `select
        (select coalesce(sum(case when s.billing_cycle = 'yearly' then round(coalesce(p.price_yearly_cents, p.price_cents * 12) / 12.0) else p.price_cents end), 0)
           from subscriptions s join plans p on p.id = s.plan_id where s.status = 'active')::bigint as mrr,
        (select count(*) from subscriptions where status = 'active')::int as active,
        (select count(*) from subscriptions where status = 'trialing' and coalesce(trial_ends_at, $3::timestamptz) >= $3::timestamptz)::int as trialing,
        (select count(*) from profiles where created_at >= $1 and created_at < $2)::int as signups,
        (select count(distinct workspace_id) from payment_operations where kind = 'subscription' and status = 'paid' and created_at >= $1 and created_at < $2)::int as conversions,
        (select count(*) from billing_events where event_type ilike '%cancel%' and created_at >= $1 and created_at < $2)::int as cancellations,
        (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status = 'paid' and created_at >= $1 and created_at < $2)::bigint as received,
        (select count(*) from subscriptions where status = 'past_due')::int as past_due,
        (select count(*) from profiles)::int as users,
        (select count(*) from workspaces where deleted_at is null)::int as workspaces,
        (select count(*) from subscriptions where comp_until > $3)::int as comp,
        (select count(*) from workspaces where admin_suspended_at is not null and deleted_at is null)::int as suspended,
        (select coalesce(sum(estimated_cost_usd), 0) from ai_usage where created_at >= $1 and created_at < $2)::float8 as ai_cost,
        (select count(*) from subscriptions where status in ('active', 'cancelled') and created_at < $1)::int as active_start`,
      [range.from, range.to, now],
    );
    const monthly = await q.query<{ month: string; signups: number; conversions: number; cancellations: number; received: number }>(
      `with m as (select generate_series(date_trunc('month', $1::timestamptz - interval '11 months'), date_trunc('month', $1::timestamptz), interval '1 month') as m)
       select to_char(m.m, 'YYYY-MM') as month,
         (select count(*) from profiles where date_trunc('month', created_at) = m.m)::int as signups,
         (select count(distinct workspace_id) from payment_operations where kind = 'subscription' and status = 'paid' and date_trunc('month', created_at) = m.m)::int as conversions,
         (select count(*) from billing_events where event_type ilike '%cancel%' and date_trunc('month', created_at) = m.m)::int as cancellations,
         (select coalesce(sum(amount_cents), 0) from payment_operations where kind in ('subscription', 'change_plan') and status = 'paid' and date_trunc('month', created_at) = m.m)::bigint as received
       from m order by m.m`,
      [now],
    );
    const origins = await q.query<{ source: string; signups: number }>(
      `select coalesce(nullif(a.utm_source, ''), case when a.ref_code is not null then 'indicação' else 'direto/sem origem' end) as source, count(*)::int as signups
       from profiles p left join signup_attributions a on a.user_id = p.id
       where p.created_at >= $1 and p.created_at < $2 group by 1 order by 2 desc limit 8`,
      [range.from, range.to],
    );
    return {
      period: range, mrrCents: Number(r.mrr), activeSubscribers: r.active, trialing: r.trialing, signups: r.signups, conversions: r.conversions,
      conversionPct: ratio(r.conversions, r.signups), cancellations: r.cancellations, churnPct: ratio(r.cancellations, r.active_start),
      receivedCents: Number(r.received), pastDue: r.past_due, usersTotal: r.users, workspacesTotal: r.workspaces, compActive: r.comp,
      suspended: r.suspended, aiCostUsd: Math.round(r.ai_cost * 10000) / 10000,
      monthly: monthly.map((x) => ({ month: x.month, signups: x.signups, conversions: x.conversions, cancellations: x.cancellations, receivedCents: Number(x.received) })),
      origins,
    };
  });
}

export type Severity = "critical" | "warning" | "info";
export interface AttentionItem {
  key: string;
  title: string;
  severity: Severity;
  detectedAt: Date;
  impact: string;
  reason: string;
  recommendation: string;
  href: string;
  status: "open" | "acknowledged" | "resolved" | "ignored";
}

/**
 * Central de atenção: só problemas que pedem ação, derivados de dados reais. Webhook rejeitado por assinatura inválida
 * NÃO é tratado como falha do sistema (é a segurança funcionando); só vira alerta quando há falha de processamento
 * ou volume anormal de rejeições.
 */
export async function attentionItems(db: Database, now = new Date()): Promise<AttentionItem[]> {
  return db.asService(async (q) => {
    const [r] = await q.query<{
      jobs_dead: number; jobs_stuck: number; outbox_dead: number; wh_failed: number; wh_rejected: number; wh_last: Date | null;
      past_due: number; pay_failed: number; banks_error: number; ai_fail: number; ai_calls: number; queue_old: number;
    }>(
      `select (select count(*) from system_jobs where status = 'dead')::int as jobs_dead,
        (select count(*) from system_jobs where status = 'running' and locked_at < $1::timestamptz - interval '15 minutes')::int as jobs_stuck,
        (select count(*) from notification_outbox where status = 'dead')::int as outbox_dead,
        (select count(*) from provider_webhook_events where status = 'failed' and received_at > $1::timestamptz - interval '24 hours')::int as wh_failed,
        (select count(*) from provider_webhook_events where not signature_valid and received_at > $1::timestamptz - interval '24 hours')::int as wh_rejected,
        (select max(received_at) from provider_webhook_events where not signature_valid and received_at > $1::timestamptz - interval '24 hours') as wh_last,
        (select count(*) from subscriptions where status = 'past_due')::int as past_due,
        (select count(*) from payment_operations where status in ('review', 'overdue') and created_at > $1::timestamptz - interval '30 days')::int as pay_failed,
        (select count(*) from bank_connections where status in ('error', 'consent_expired') and revoked_at is null)::int as banks_error,
        (select count(*) filter (where not succeeded) from ai_usage where created_at > $1::timestamptz - interval '1 hour')::int as ai_fail,
        (select count(*) from ai_usage where created_at > $1::timestamptz - interval '1 hour')::int as ai_calls,
        (select count(*) from system_jobs where status = 'pending' and run_after < $1::timestamptz - interval '10 minutes')::int as queue_old`,
      [now],
    );
    // "Resolvido"/"ignorado" vale por 24 h: se o problema continuar depois disso, o alerta volta a aparecer.
    const states = new Map((await q.query<{ alert_key: string; status: AttentionItem["status"] }>(
      "select alert_key, case when status in ('resolved', 'ignored') and updated_at < $1::timestamptz - interval '24 hours' then 'open' else status end as status from admin_alert_states",
      [now],
    )).map((s) => [s.alert_key, s.status]));
    const items: Omit<AttentionItem, "status">[] = [];
    if (r.jobs_dead) items.push({ key: "jobs.dead", title: `${r.jobs_dead} tarefa(s) automática(s) esgotaram as tentativas`, severity: "critical", detectedAt: now,
      impact: "Algo que deveria ter acontecido (resposta, lembrete, sincronização) não aconteceu.", reason: "O processamento falhou várias vezes seguidas.",
      recommendation: "Abra Monitoramento → Filas, leia o erro resumido e reprocesse depois de corrigir a causa.", href: "/super-admin/monitoramento" });
    if (r.jobs_stuck) items.push({ key: "jobs.stuck", title: `${r.jobs_stuck} tarefa(s) travada(s) há mais de 15 minutos`, severity: "warning", detectedAt: now,
      impact: "Respostas podem atrasar.", reason: "Um processamento começou e não terminou.", recommendation: "Verifique o Monitoramento; se persistir, avalie o provedor envolvido.", href: "/super-admin/monitoramento" });
    if (r.queue_old > 20) items.push({ key: "jobs.queue", title: `Fila acumulada: ${r.queue_old} tarefas atrasadas`, severity: "warning", detectedAt: now,
      impact: "Atrasos em respostas e notificações.", reason: "O processador não está dando conta do volume ou está parado.", recommendation: "Confirme o agendamento (cron) e a saúde do banco.", href: "/super-admin/monitoramento" });
    if (r.outbox_dead) items.push({ key: "outbox.dead", title: `${r.outbox_dead} notificação(ões) não entregue(s)`, severity: "warning", detectedAt: now,
      impact: "Clientes deixaram de receber avisos.", reason: "Canal de envio recusou ou está sem configuração.", recommendation: "Confira E-mails e WhatsApp na Central de Integrações.", href: "/super-admin/integracoes" });
    if (r.wh_failed) items.push({ key: "webhooks.failed", title: `${r.wh_failed} evento(s) de provedor falharam no processamento (24 h)`, severity: "critical", detectedAt: now,
      impact: "Pagamentos, mensagens ou sincronizações podem não ter sido registrados.", reason: "O evento chegou autenticado, mas o processamento deu erro.",
      recommendation: "Veja Monitoramento → Webhooks para o provedor afetado.", href: "/super-admin/monitoramento" });
    if (r.wh_rejected >= 20) items.push({ key: "webhooks.rejected", title: `${r.wh_rejected} chamadas recusadas por assinatura inválida (24 h)`, severity: "info", detectedAt: r.wh_last ?? now,
      impact: "Nenhum, se forem tentativas externas: a segurança bloqueou corretamente.", reason: "A requisição não passou na validação de autenticidade.",
      recommendation: "Se for um provedor seu, confira se o segredo do webhook é o mesmo dos dois lados.", href: "/super-admin/monitoramento" });
    if (r.past_due) items.push({ key: "billing.past_due", title: `${r.past_due} assinatura(s) com pagamento pendente`, severity: "warning", detectedAt: now,
      impact: "Receita em risco e acesso em período de carência.", reason: "Cobrança vencida sem confirmação de pagamento.", recommendation: "Abra Assinaturas → Inadimplência.", href: "/super-admin/assinaturas?aba=inadimplencia" });
    if (r.pay_failed) items.push({ key: "billing.payments", title: `${r.pay_failed} cobrança(s) em revisão ou vencida(s) (30 dias)`, severity: "warning", detectedAt: now,
      impact: "Pagamentos podem não ter sido confirmados.", reason: "Status retornado pelo provedor de pagamento.", recommendation: "Confira em Assinaturas → Pagamentos.", href: "/super-admin/assinaturas?aba=pagamentos" });
    if (r.banks_error) items.push({ key: "openfinance.errors", title: `${r.banks_error} conexão(ões) bancária(s) com erro ou consentimento expirado`, severity: "info", detectedAt: now,
      impact: "Extratos desses clientes deixam de atualizar.", reason: "Erro no banco ou consentimento vencido.", recommendation: "O titular precisa reconectar; acompanhe em Open Finance.", href: "/super-admin/integracoes/open-finance" });
    if (r.ai_calls >= 10 && r.ai_fail / r.ai_calls > 0.2) items.push({ key: "ai.failures", title: `IA com ${Math.round((r.ai_fail / r.ai_calls) * 100)}% de falhas na última hora`, severity: "critical", detectedAt: now,
      impact: "Assistente respondendo com erro.", reason: "Falhas na chamada ao modelo (limite, chave ou indisponibilidade).", recommendation: "Teste o Gemini em Integrações e veja o consumo em IA.", href: "/super-admin/ia" });
    for (const c of await configMissing()) items.push(c);
    return items.map((i) => ({ ...i, status: states.get(i.key) ?? "open" })).filter((i) => i.status !== "resolved" && i.status !== "ignored");
  });
}

async function configMissing(): Promise<Omit<AttentionItem, "status">[]> {
  const { integrationConfig } = await import("@/lib/env");
  const now = new Date();
  const important: Record<string, string> = { gemini: "/super-admin/integracoes", resend: "/super-admin/emails", baileys_whaileys: "/super-admin/whatsapp", billing: "/super-admin/integracoes", pluggy: "/super-admin/integracoes/open-finance" };
  return integrationConfig().filter((c) => c.key in important && !c.configured).map((c) => ({
    key: `config.${c.key}`, title: `${c.label}: não configurado`, severity: "info" as const, detectedAt: now,
    impact: "A funcionalidade correspondente fica indisponível para os clientes.", reason: `Faltam variáveis no servidor: ${c.missing.join(", ")}.`,
    recommendation: "Siga o passo a passo da integração (as chaves ficam no servidor, nunca no painel).", href: important[c.key],
  }));
}
