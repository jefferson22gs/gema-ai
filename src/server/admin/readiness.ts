import type { Database } from "@/lib/db/types";
import { integrationConfig } from "@/lib/env";

/**
 * Checklist "Preparando a plataforma para começar a vender" (V7 §29/§32). Cada item é calculado a partir de
 * evidência real (configuração do servidor, banco, uso registrado). Ninguém marca "homologado" manualmente:
 * configurado ≠ homologado; homologado exige uso real registrado (ex.: e-mail entregue, pagamento confirmado).
 */
export type ReadinessState = "homologado" | "configurado" | "pendente" | "bloqueado";

export interface ReadinessItem {
  key: string;
  title: string;
  state: ReadinessState;
  missing: string;
  impact: string;
  howTo: string;
  href: string;
  evidence: string;
}

export async function readinessChecklist(db: Database): Promise<ReadinessItem[]> {
  const cfg = new Map<string, { configured: boolean; missing: string[] }>(integrationConfig().map((c) => [c.key, c]));
  const ok = (k: string) => cfg.get(k)?.configured === true;
  const miss = (k: string) => cfg.get(k)?.missing.join(", ") || "—";
  const [e] = await db.asService((q) => q.query<{
    email_delivered: number; ai_ok: number; wa_inbound: number; wa_linked: number; paid: number; of_connected: number;
    plan_price: number | null; plan_public: number; site_published: number; owners_mfa_flag: boolean | null; users: number;
  }>(
    `select (select count(*) from email_messages where status in ('accepted', 'delivered'))::int as email_delivered,
      (select count(*) from ai_usage where succeeded)::int as ai_ok,
      (select count(*) from messages m join conversations c on c.id = m.conversation_id where c.channel = 'whatsapp' and m.role = 'user')::int as wa_inbound,
      (select count(*) from channel_accounts where status = 'verified' and provider <> 'dashboard')::int as wa_linked,
      (select count(*) from payment_operations where kind = 'subscription' and status = 'paid')::int as paid,
      (select count(*) from bank_connections where status = 'updated')::int as of_connected,
      (select price_cents from plans where is_public and active order by highlight desc, sort_order limit 1)::int as plan_price,
      (select count(*) from plans where is_public and active)::int as plan_public,
      (select count(*) from site_content_versions where status = 'published')::int as site_published,
      (select enabled from feature_flags where key = 'admin.require_mfa') as owners_mfa_flag,
      (select count(*) from profiles)::int as users`,
  ));
  const st = (homologated: boolean, configured: boolean): ReadinessState => (homologated ? "homologado" : configured ? "configurado" : "pendente");
  return [
    { key: "dominio", title: "Domínio", state: process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://") ? "homologado" : "pendente", missing: process.env.NEXT_PUBLIC_APP_URL ? "—" : "NEXT_PUBLIC_APP_URL",
      impact: "Links de e-mail, webhooks e login dependem do endereço público.", howTo: "Domínio apontado para a Vercel com HTTPS.", href: "/super-admin/integracoes", evidence: process.env.NEXT_PUBLIC_APP_URL ?? "não definido" },
    { key: "banco", title: "Banco de dados", state: ok("supabase") ? "homologado" : "pendente", missing: miss("supabase"),
      impact: "Sem banco nada funciona.", howTo: "Variáveis do Supabase no servidor.", href: "/super-admin/monitoramento", evidence: ok("supabase") ? "respondendo (esta página carregou do banco)" : "sem configuração" },
    { key: "auth", title: "Autenticação", state: e.users > 0 ? "homologado" : st(false, ok("supabase")), missing: "—",
      impact: "Cadastro e login dos clientes.", howTo: "Supabase Auth com e-mail e Google; MFA opcional.", href: "/super-admin/equipe", evidence: `${e.users} conta(s) criada(s)` },
    { key: "email", title: "E-mails", state: st(e.email_delivered > 0, ok("resend") || ok("brevo")), missing: ok("resend") || ok("brevo") ? "domínio verificado e primeiro envio" : miss("resend"),
      impact: "Confirmação de cadastro, recuperação de senha e avisos.", howTo: "Chave Resend + domínio verificado (DKIM/SPF).", href: "/super-admin/emails", evidence: `${e.email_delivered} e-mail(s) aceito(s)/entregue(s)` },
    { key: "gemini", title: "Gemini (IA)", state: st(e.ai_ok > 0, ok("gemini")), missing: miss("gemini"),
      impact: "Assistente, transcrição e leitura de documentos.", howTo: "GEMINI_API_KEY com teto de gasto.", href: "/super-admin/ia", evidence: `${e.ai_ok} chamada(s) bem-sucedida(s)` },
    { key: "whatsapp", title: "WhatsApp", state: st(e.wa_inbound > 0 && e.wa_linked > 0, ok("baileys_whaileys") || ok("meta_cloud")), missing: ok("baileys_whaileys") ? "parear o número central" : miss("baileys_whaileys"),
      impact: "Atendimento pelo número único.", howTo: "Instância no motor + QR pelo Super Admin → WhatsApp → Conexão.", href: "/super-admin/whatsapp", evidence: `${e.wa_linked} vínculo(s), ${e.wa_inbound} mensagem(ns) recebida(s)` },
    { key: "openfinance", title: "Open Finance", state: st(e.of_connected > 0, ok("pluggy")), missing: ok("pluggy") ? "primeira conexão real (bancos reais exigem contrato)" : miss("pluggy"),
      impact: "Importação automática de extratos (somente leitura).", howTo: "Credenciais Pluggy + webhook.", href: "/super-admin/integracoes/open-finance", evidence: `${e.of_connected} conexão(ões) atualizada(s)` },
    { key: "asaas", title: "Asaas (cobrança)", state: st(e.paid > 0, ok("billing")), missing: miss("billing"),
      impact: "Sem cobrança real não há assinatura paga.", howTo: "Conta Asaas (sandbox → produção), chave e token do webhook.", href: "/super-admin/integracoes", evidence: `${e.paid} pagamento(s) de assinatura confirmado(s)` },
    { key: "preco", title: "Preço", state: e.plan_public === 1 && e.plan_price ? "homologado" : "pendente", missing: e.plan_public === 1 ? "—" : "exatamente um plano público",
      impact: "Site, checkout e banco precisam mostrar o mesmo valor.", howTo: "Plano único em Plano e cupons.", href: "/super-admin/planos", evidence: e.plan_price ? `R$ ${(e.plan_price / 100).toFixed(2).replace(".", ",")}/mês` : "sem plano público" },
    { key: "checkout", title: "Checkout", state: e.paid > 0 ? "homologado" : ok("billing") ? "configurado" : "bloqueado", missing: ok("billing") ? "pagamento de teste ponta a ponta" : "credenciais Asaas",
      impact: "Cliente consegue contratar.", howTo: "Teste completo em sandbox antes de produção.", href: "/super-admin/assinaturas", evidence: `${e.paid} pagamento(s) confirmado(s)` },
    { key: "landing", title: "Landing page", state: e.site_published > 0 ? "homologado" : "configurado", missing: e.site_published > 0 ? "—" : "publicar a primeira versão no editor (o site usa o conteúdo padrão até lá)",
      impact: "Primeira impressão e conversão.", howTo: "Editor da landing page → Publicar.", href: "/super-admin/site", evidence: e.site_published ? "versão publicada pelo editor" : "conteúdo padrão do código" },
    { key: "seguranca", title: "Segurança", state: e.owners_mfa_flag ? "homologado" : "configurado", missing: e.owners_mfa_flag ? "—" : "ativar 2 fatores obrigatório para administradores",
      impact: "Protege a conta com mais poder do sistema.", howTo: "Cadastre seu código em Configurações da conta e ligue a política em Equipe.", href: "/super-admin/equipe", evidence: e.owners_mfa_flag ? "2 fatores obrigatório" : "2 fatores opcional" },
    { key: "testes", title: "Testes automatizados", state: "configurado", missing: "execução no ambiente real (E2E autenticado)",
      impact: "Evita regressões.", howTo: "Pipeline de qualidade antes de cada publicação.", href: "/super-admin/monitoramento", evidence: "pipeline local (lint, tipos, unitários, integração, E2E)" },
    { key: "homologacao", title: "Homologação", state: e.paid > 0 && e.wa_inbound > 0 && e.email_delivered > 0 ? "homologado" : "pendente", missing: "fluxos reais ponta a ponta (cadastro → pagamento → WhatsApp → e-mail)",
      impact: "Garantia de que tudo funciona junto com clientes reais.", howTo: "Executar o roteiro de homologação com uma conta de teste.", href: "/super-admin/academy", evidence: "derivado dos itens acima" },
  ];
}
