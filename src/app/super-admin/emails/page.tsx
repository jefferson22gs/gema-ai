import type { Metadata } from "next";
import { Section, StateBadge } from "@/components/admin/ui";
import { AdminTable } from "@/components/admin/table";
import { env } from "@/lib/env";
import { auditAdminView, emailStats } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";

export const metadata: Metadata = { title: "E-mails" };

const TEMPLATES: [string, string][] = [
  ["welcome", "Boas-vindas / início do teste"], ["login_verification", "Confirmação de acesso"], ["billing_receipt", "Pagamento confirmado"],
  ["security_alert", "Comunicação de segurança"], ["integration_disconnected", "Integração desconectada"], ["reminder", "Lembretes"],
  ["briefing", "Briefing diário"], ["weekly_summary", "Resumo semanal"], ["workspace_invite", "Convite para workspace"],
];

/**
 * Central de e-mails. Confirmação de cadastro e recuperação de senha são enviadas pelo Supabase Auth (SMTP do projeto);
 * os demais templates são do App Assessor, com layout fixo e conteúdo escapado.
 */
export default async function Emails() {
  const s = await requireAdminPermission("integrations.read");
  await auditAdminView(s.userId, "emails");
  const rows = await emailStats();
  const from = env.emailFrom();
  return (
    <div className="space-y-6">
      <Section tour="email-providers" title="Provedores e remetente">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-subtle">Resend (principal)</dt><dd className="mt-1"><StateBadge state={env.resendApiKey() ? "validation" : "not_configured"} label={env.resendApiKey() ? "Chave definida" : "Não configurado"} /></dd></div>
          <div><dt className="text-xs text-subtle">Brevo (reserva)</dt><dd className="mt-1"><StateBadge state={env.brevoApiKey() ? "validation" : "not_configured"} label={env.brevoApiKey() ? "Chave definida" : "Não configurado"} /></dd></div>
          <div><dt className="text-xs text-subtle">Remetente</dt><dd className="mt-1 text-muted">{from ?? "EMAIL_FROM não definido"}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-muted">Primário: <strong className="text-fg">{env.emailPrimaryProvider()}</strong>. Reserva só quando o primário recusa comprovadamente; resultado ambíguo não gera reenvio. O domínio precisa estar verificado (DKIM/SPF) no provedor.</p>
      </Section>
      <Section tour="email-templates" title="Templates transacionais" description="Layout fixo da marca; texto de cada template é mantido no código com revisão. Assinantes podem desligar avisos não essenciais em Configurações.">
        <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">{TEMPLATES.map(([k, l]) => <li key={k} className="rounded-lg border border-border px-3 py-2">{l}<span className="block text-xs text-subtle">{k}</span></li>)}</ul>
        <p className="mt-3 text-xs text-subtle">Confirmação de cadastro e recuperação de senha são enviadas pelo Supabase Auth.</p>
      </Section>
      <AdminTable tour="email-history" headers={["Provedor", "Status", "Mensagens (30 dias)"]} rows={rows.map((r) => [r.provider ?? "—", r.status, r.n])} empty="Nenhum e-mail enviado nos últimos 30 dias." />
    </div>
  );
}
