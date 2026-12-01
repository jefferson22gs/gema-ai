import { BRAND } from "@/lib/brand";

/** Templates transacionais em PT-BR. Conteúdo do usuário é sempre escapado. */
const C = BRAND.colors;
export type TemplateId =
  | "welcome"
  | "login_verification"
  | "billing_receipt"
  | "briefing"
  | "reminder"
  | "security_alert"
  | "integration_disconnected"
  | "weekly_summary"
  | "workspace_invite";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function layout(title: string, bodyText: string, cta?: { label: string; url: string }): { html: string; text: string } {
  const paragraphs = bodyText.split("\n").map((l) => (l.trim() ? `<p style="margin:0 0 12px">${escapeHtml(l)}</p>` : "")).join("");
  const button = cta
    ? `<p style="margin:26px 0 8px"><a href="${escapeHtml(cta.url)}" style="background:${C.primary};color:#FFFFFF;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block">${escapeHtml(cta.label)}</a></p>`
    : "";
  // Identidade App Assessor: faixa navy com o nome (texto, não imagem — muitos clientes bloqueiam imagens), corpo claro.
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:${C.surface};font-family:Inter,Segoe UI,Arial,sans-serif;color:${C.navy}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #DDE3EE">
<tr><td style="background:${C.navy};padding:22px 32px"><span style="font-size:19px;font-weight:700;color:#FFFFFF;letter-spacing:-.01em">${BRAND.name}</span><span style="display:block;margin-top:4px;font-size:12px;color:${C.sky}">${BRAND.slogan}</span></td></tr>
<tr><td style="height:3px;background:${C.primary};background-image:linear-gradient(90deg,${C.primary},${C.green})"></td></tr>
<tr><td style="padding:28px 32px 8px;font-size:15px;line-height:1.6;color:#3B4865"><h1 style="font-size:21px;font-weight:700;margin:0 0 16px;color:${C.navy}">${escapeHtml(title)}</h1>${paragraphs}${button}</td></tr>
<tr><td style="padding:18px 32px 26px;font-size:12px;line-height:1.5;color:#566380;border-top:1px solid #EAEEF6">Você recebeu este e-mail porque possui conta no ${BRAND.name}. Preferências de notificação em Configurações.<br>${BRAND.domain} · desenvolvido por ${BRAND.developer}</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${title}\n\n${bodyText}${cta ? `\n\n${cta.label}: ${cta.url}` : ""}\n\n— ${BRAND.name} · ${BRAND.slogan}`;
  return { html, text };
}

export function renderTemplate(id: TemplateId, data: Record<string, string>, appUrl: string): RenderedEmail {
  const name = data.name ? `, ${data.name}` : "";
  switch (id) {
    case "welcome":
      return { subject: `Bem-vindo ao ${BRAND.name}`, ...layout(`Boas-vindas${name}`, "Sua conta foi criada. Configure agenda, finanças e integrações no painel.", { label: "Abrir painel", url: `${appUrl}/app` }) };
    case "login_verification":
      return { subject: "Seu código de verificação", ...layout("Código de verificação", `Use o código ${data.code ?? ""} para confirmar. Ele expira em 10 minutos.\nSe não foi você, ignore este e-mail.`) };
    case "billing_receipt":
      return { subject: "Recibo da sua assinatura", ...layout("Recibo", `Plano: ${data.plan ?? ""}\nValor: ${data.amount ?? ""}\nPeríodo: ${data.period ?? ""}`, { label: "Ver assinatura", url: `${appUrl}/app/assinatura` }) };
    case "briefing":
      return { subject: `Seu briefing de ${data.date ?? "hoje"}`, ...layout("Briefing do dia", data.body ?? "", { label: "Ver no painel", url: `${appUrl}/app/briefings` }) };
    case "reminder":
      return { subject: `Lembrete: ${data.title ?? ""}`, ...layout("Lembrete", data.body ?? data.title ?? "", { label: "Abrir", url: `${appUrl}/app/notificacoes` }) };
    case "security_alert":
      return { subject: "Alerta de segurança da sua conta", ...layout("Atividade de segurança", data.body ?? "Detectamos uma alteração de segurança na sua conta.", { label: "Revisar", url: `${appUrl}/app/configuracoes` }) };
    case "integration_disconnected":
      return { subject: `Integração desconectada: ${data.integration ?? ""}`, ...layout("Integração desconectada", `A integração ${data.integration ?? ""} precisa ser reconectada.`, { label: "Reconectar", url: `${appUrl}/app/integracoes` }) };
    case "weekly_summary":
      return { subject: "Seu resumo semanal", ...layout("Resumo semanal", data.body ?? "", { label: "Ver relatório", url: `${appUrl}/app/financas` }) };
    case "workspace_invite":
      return {
        subject: `Convite para ${data.workspace ?? "um workspace"} no ${BRAND.name}`,
        ...layout(
          "Você foi convidado",
          `${data.inviter ?? "Um membro"} convidou você para o workspace "${data.workspace ?? ""}" como ${data.role ?? "membro"}.\nO convite vale por 7 dias e só funciona para este e-mail.\nSeus dados pessoais continuam privados no seu workspace pessoal.`,
          data.link?.startsWith(appUrl) ? { label: "Aceitar convite", url: data.link } : undefined,
        ),
      };
  }
}
