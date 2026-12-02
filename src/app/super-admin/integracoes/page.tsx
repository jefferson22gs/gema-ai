import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Section, StateBadge, type ServiceState } from "@/components/admin/ui";
import { Alert } from "@/components/ui/primitives";
import { env, integrationConfig } from "@/lib/env";
import { formatDateTime } from "@/lib/time";
import { runIntegrationChecks } from "@/server/admin/integration-checks";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { db } from "@/lib/db";
import { isEnabled } from "@/server/admin/control";
import { hasAdminPermission } from "@/server/admin/permissions";
import { platformSettingAction, toggleIntegrationAction } from "./actions";
import { mpSandbox } from "@/server/billing/mercadopago";
import { cachedSetting, loadPlatformSettings } from "@/server/admin/settings";

export const metadata: Metadata = { title: "Central de integrações" };

interface Card { key: string; name: string; purpose: string; state: ServiceState; env: string; howTo: string; docs: string; href?: string; missing?: string; flag?: string }

/** Central de Integrações (V7 §14). Segredos ficam só no servidor; esta tela nunca exibe valores. */
export default async function Integracoes({ searchParams }: PageProps<"/super-admin/integracoes">) {
  await connection();
  const s = await requireAdminPermission("integrations.read");
  await auditAdminView(s.userId, "integracoes");
  const sp = await searchParams;
  const checks = sp.testar === "1" ? await runIntegrationChecks() : null;
  const cfg = new Map(integrationConfig().map((c) => [c.key as string, c]));
  const ok = (k: string) => cfg.get(k)?.configured === true;
  const miss = (k: string) => cfg.get(k)?.missing.join(", ");
  const probe = new Map((checks ?? []).map((c) => [c.key, c]));
  const st = (k: string, fallback: ServiceState): ServiceState => (ok(k) ? fallback : "not_configured");
  const cards: Card[] = [
    { key: "gemini", name: "Gemini", purpose: "Assistente, transcrição e leitura de documentos.", state: st("gemini", "ok"), env: "produção", howTo: "GEMINI_API_KEY com teto de gasto (GEMINI_MAX_MONTHLY_USD).", docs: "https://ai.google.dev/gemini-api/docs", href: "/super-admin/ia", missing: miss("gemini") },
    { key: "whaileys", name: "WhatsApp — Whaileys", purpose: "Número único com botões e listas.", state: st("baileys_whaileys", "validation"), env: "motor próprio", howTo: "WHAILEYS_* no servidor; pareamento em WhatsApp → Conexão.", docs: "/super-admin/whatsapp", href: "/super-admin/whatsapp", missing: miss("baileys_whaileys") },
    { key: "evolution", name: "WhatsApp — Evolution", purpose: "Alternativa de motor (mídia, grupos).", state: st("evolution", "validation"), env: "motor próprio", howTo: "EVOLUTION_* com token da instância (não a chave global).", docs: "https://doc.evolution-api.com", missing: miss("evolution") },
    { key: "meta", name: "WhatsApp Business Cloud API", purpose: "Provedor oficial da Meta.", state: st("meta_cloud", "validation"), env: "produção", howTo: "Conta Business verificada, número e token permanente (META_*).", docs: "https://developers.facebook.com/docs/whatsapp/cloud-api", missing: miss("meta_cloud") },
    { key: "pluggy", name: "Pluggy (Open Finance)", purpose: "Extratos bancários, somente leitura.", state: ok("pluggy") ? "sandbox" : env.pluggyClientId() ? "degraded" : "not_configured", env: "sandbox até contrato", howTo: "PLUGGY_CLIENT_ID/SECRET + segredo do webhook.", docs: "https://docs.pluggy.ai", href: "/super-admin/integracoes/open-finance", missing: miss("pluggy") },
    { key: "asaas", name: "Asaas", purpose: "Assinatura do SaaS e cobranças PIX/boleto.", state: st("billing", "sandbox"), env: process.env.ASAAS_ENV === "production" ? "produção" : "sandbox", howTo: "ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN, ASAAS_ENV (sandbox primeiro).", docs: "https://docs.asaas.com", href: "/super-admin/assinaturas", missing: miss("billing") },
    { key: "mercadopago", name: "Mercado Pago", purpose: "Assinatura alternativa (homologação isolada do Asaas).", state: mpSandbox() ? "sandbox" : "not_configured", env: "sandbox", howTo: "MP_ENV=sandbox, MP_TEST_ACCESS_TOKEN (TEST-…) e MP_TEST_WEBHOOK_SECRET; webhook /api/webhooks/mercadopago no painel do Mercado Pago.", docs: "https://www.mercadopago.com.br/developers/pt/docs/subscriptions", href: "/super-admin/assinaturas", missing: mpSandbox() ? undefined : "MP_ENV, MP_TEST_ACCESS_TOKEN, MP_TEST_WEBHOOK_SECRET" },
    { key: "google", name: "Google Workspace", purpose: "Login, Agenda, Drive, Gmail e Meet.", state: env.googleClientId() ? "validation" : "not_configured", env: "produção", howTo: "Cliente OAuth com redirecionamentos do Supabase e do app; escopos sensíveis exigem verificação do Google.", docs: "https://console.cloud.google.com/apis/credentials", missing: miss("google") },
    { key: "resend", name: "Resend", purpose: "E-mails transacionais.", state: st("resend", "validation"), env: "produção", howTo: "Chave de envio + domínio verificado (DKIM/SPF).", docs: "https://resend.com/domains", href: "/super-admin/emails", missing: miss("resend") },
    { key: "brevo", name: "Brevo", purpose: "E-mail de reserva.", state: st("brevo", "validation"), env: "produção", howTo: "BREVO_API_KEY e remetente validado.", docs: "https://app.brevo.com", missing: miss("brevo") },
    { key: "supabase", name: "Supabase", purpose: "Banco, autenticação e arquivos.", state: st("supabase", "ok"), env: "produção", howTo: "URL, chave pública e service role no servidor.", docs: "https://supabase.com/dashboard", missing: miss("supabase") },
    { key: "vercel", name: "Vercel", purpose: "Hospedagem e publicação automática do GitHub.", state: process.env.VERCEL ? "ok" : "unknown", env: process.env.VERCEL_ENV ?? "local", howTo: "Projeto ligado ao repositório; variáveis em Settings → Environment Variables.", docs: "https://vercel.com/dashboard" },
    { key: "cloudflare", name: "Cloudflare", purpose: "DNS do domínio (sem proxy no apontamento da Vercel).", state: "unknown", env: "DNS", howTo: "Registros A/CNAME da Vercel e DKIM/SPF do e-mail. Verificação pelo painel do provedor.", docs: "https://dash.cloudflare.com" },
    { key: "sentry", name: "Sentry", purpose: "Monitoramento de erros.", state: env.sentryDsn() ? "ok" : "not_configured", env: "produção", howTo: "SENTRY_DSN (opcional; sem ele, erros ficam nos logs da Vercel).", docs: "https://sentry.io", missing: env.sentryDsn() ? undefined : "SENTRY_DSN" },
    { key: "push", name: "Notificações push (PWA)", purpose: "Avisos no celular e no computador.", state: st("push", "ok"), env: "produção", howTo: "Chaves VAPID pública e privada.", docs: "/super-admin/monitoramento", missing: miss("push") },
    { key: "fiscal", name: "Provedor fiscal (NFS-e)", purpose: "Emissão de notas.", state: "not_configured", env: "—", howTo: "Escolher emissor homologado e certificado A1 (decisão do proprietário).", docs: "/super-admin/academy" },
  ];
  const FLAG_OF: Record<string, string> = {
    gemini: "integration.gemini", whaileys: "integration.baileys_whaileys", evolution: "integration.evolution", meta: "integration.meta_cloud",
    pluggy: "integration.pluggy", asaas: "integration.asaas", mercadopago: "integration.mercadopago", google: "integration.google", resend: "integration.resend", brevo: "integration.brevo",
  };
  for (const c of cards) c.flag = FLAG_OF[c.key];
  const flagState = new Map(await Promise.all(Object.values(FLAG_OF).map(async (k) => [k, await isEnabled(db, k)] as const)));
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "settings.manage");
  const probeFor: Record<string, string> = { gemini: "Gemini", whaileys: "WhatsApp (Whaileys)", meta: "WhatsApp Cloud API (Meta)", pluggy: "Pluggy", asaas: "Asaas", google: "Google OAuth", resend: "Resend" };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">Credenciais ficam só no ambiente do servidor (Vercel). Esta tela nunca exibe valores. O teste é somente leitura.</p>
        <Link data-tour="integrations-run" href="/super-admin/integracoes?testar=1" className="rounded-lg bg-gold px-4 py-2 text-sm font-medium text-on-gold">Testar conexões agora</Link>
      </div>
      {!checks ? <Alert tone="neutral">Clique em “Testar conexões agora” para verificar cada provedor com as credenciais do servidor.</Alert> : null}
      <ul data-tour="integrations-list" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => {
          const p = probe.get(probeFor[c.key] ?? "");
          const state: ServiceState = p ? (p.result === "ok" ? (c.state === "sandbox" ? "sandbox" : "ok") : p.result === "falhou" ? "down" : "not_configured") : c.state;
          return (
            <li key={c.key} className="flex flex-col rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-medium">{c.name}</p><p className="mt-0.5 text-xs text-muted">{c.purpose}</p></div>
                <StateBadge state={state} />
              </div>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-subtle">Ambiente</dt><dd className="text-muted">{c.env}</dd>
                {c.missing ? <><dt className="text-subtle">Falta</dt><dd className="text-muted">{c.missing}</dd></> : null}
                {p ? <><dt className="text-subtle">Teste</dt><dd className="text-muted">{p.detail} · {formatDateTime(p.checkedAt, "America/Sao_Paulo")}</dd></> : null}
                <dt className="text-subtle">Configurar</dt><dd className="text-muted">{c.howTo}</dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2 pt-3 text-xs">
                {c.href ? <Link href={c.href} className="rounded-lg border border-border px-2.5 py-1 text-muted hover:text-fg">Abrir central</Link> : null}
                {c.flag && canManage ? (
                  <form action={toggleIntegrationAction}>
                    <input type="hidden" name="key" value={c.flag} />
                    <input type="hidden" name="enabled" value={String(!flagState.get(c.flag))} />
                    <button type="submit" className={`rounded-lg border px-2.5 py-1 ${flagState.get(c.flag) ? "border-success/50 text-success" : "border-border text-muted"} hover:text-fg`} aria-pressed={flagState.get(c.flag)}>
                      {flagState.get(c.flag) ? "Ligada · desligar" : "Desligada · ligar"}
                    </button>
                  </form>
                ) : c.flag ? <span className="rounded-lg border border-border px-2.5 py-1 text-muted">{flagState.get(c.flag) ? "Ligada" : "Desligada"}</span> : null}
                <a href={c.docs} target={c.docs.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="rounded-lg border border-border px-2.5 py-1 text-muted hover:text-fg">Documentação</a>
              </div>
            </li>
          );
        })}
      </ul>
      <PlatformSettings canManage={hasAdminPermission(s.adminRole ?? "", "active", "settings.manage")} />
      <Section title="Rotação de credenciais">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Gere a credencial nova no painel do provedor.</li>
          <li>Atualize a variável na Vercel (Settings → Environment Variables).</li>
          <li>Republique e clique em “Testar conexões agora”.</li>
          <li>Revogue a credencial antiga no provedor.</li>
        </ol>
        <p className="mt-3 text-xs text-subtle">Nunca envie chaves por chat, e-mail ou commit. Credencial exposta deve ser revogada.</p>
      </Section>
    </div>
  );
}

/** Configurações não secretas editáveis sem deploy (valem em até 30 s). */
async function PlatformSettings({ canManage }: { canManage: boolean }) {
  await loadPlatformSettings(db);
  const number = cachedSetting("whatsapp.public_number") ?? process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "";
  const email = cachedSetting("email.primary_provider") ?? env.emailPrimaryProvider();
  return (
    <Section title="Configurações da plataforma" description="Valores não secretos. Chaves de API continuam só no servidor.">
      <div className="grid gap-4 md:grid-cols-2">
        <form action={platformSettingAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="key" value="whatsapp.public_number" />
          <label className="grid gap-1 text-sm"><span className="text-muted">Número público do WhatsApp (mostrado para vincular)</span>
            <input name="value" defaultValue={number} placeholder="+5511999998888" disabled={!canManage} className="h-10 rounded-lg border border-border bg-bg px-3" /></label>
          {canManage ? <button type="submit" className="h-10 rounded-lg bg-gold px-3 text-sm font-medium text-on-gold">Salvar</button> : null}
        </form>
        <form action={platformSettingAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="key" value="email.primary_provider" />
          <label className="grid gap-1 text-sm"><span className="text-muted">Provedor principal de e-mail</span>
            <select name="value" defaultValue={email} disabled={!canManage} className="h-10 rounded-lg border border-border bg-bg px-3"><option value="resend">Resend</option><option value="brevo">Brevo</option></select></label>
          {canManage ? <button type="submit" className="h-10 rounded-lg bg-gold px-3 text-sm font-medium text-on-gold">Salvar</button> : null}
        </form>
      </div>
      <p className="mt-3 text-xs text-subtle">O motor do WhatsApp é escolhido em WhatsApp → Conexão.</p>
    </Section>
  );
}
