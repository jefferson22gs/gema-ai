import type { AdminPermission } from "@/server/admin/permissions";

/**
 * Mapa único do Owner Control Center: sidebar, busca Ctrl+K, breadcrumbs, tours e checagem de permissão do menu
 * leem daqui. Cada item aponta para uma rota REAL (testado em tests/unit/admin-navigation.test.ts). Itens que
 * pertencem a duas categorias apontam para a mesma tela canônica.
 */
export interface AdminNavItem {
  href: string;
  label: string;
  description: string;
  icon: string;
  permission: AdminPermission;
  keywords?: string[];
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    id: "executiva", label: "Visão executiva",
    items: [
      { href: "/super-admin", label: "Visão geral", description: "Saúde do negócio, alertas e ações rápidas.", icon: "dashboard", permission: "overview.read", keywords: ["inicio", "home", "kpi"] },
      { href: "/super-admin/financeiro", label: "Financeiro SaaS", description: "MRR, receita, inadimplência, custos e margem do App Assessor.", icon: "wallet", permission: "billing.read", keywords: ["mrr", "arr", "receita", "ltv", "cac", "churn"] },
      { href: "/super-admin/custos", label: "Custos e lucratividade", description: "Custos por provedor, por cliente e margem.", icon: "receipt", permission: "billing.read", keywords: ["custo", "margem", "gemini", "fatura"] },
      { href: "/super-admin/simulador", label: "Simulador de crescimento", description: "Projeções de 100 a 100.000 assinantes.", icon: "chart", permission: "billing.read", keywords: ["projecao", "cenario", "break even"] },
    ],
  },
  {
    id: "comercial", label: "Clientes e comercial",
    items: [
      { href: "/super-admin/clientes", label: "Clientes", description: "Contas, situação, teste, cortesia e suspensão.", icon: "users", permission: "clients.read", keywords: ["assinante", "conta", "cortesia", "trial"] },
      { href: "/super-admin/assinaturas", label: "Assinaturas", description: "Ativas, testes, pagamentos e inadimplência.", icon: "credit", permission: "billing.read", keywords: ["pagamento", "inadimplencia", "renovacao", "cancelamento"] },
      { href: "/super-admin/planos", label: "Plano e cupons", description: "Preço, limites, teste do plano único e cupons.", icon: "tag", permission: "billing.read", keywords: ["preco", "cupom", "21,90"] },
      { href: "/super-admin/crescimento", label: "Afiliados e indicações", description: "Parceiros, links de indicação e comissões.", icon: "handshake", permission: "content.read", keywords: ["afiliado", "indicacao", "comissao"] },
    ],
  },
  {
    id: "comunicacao", label: "Comunicação e suporte",
    items: [
      { href: "/super-admin/whatsapp", label: "WhatsApp", description: "Número central, conexão, clientes vinculados e filas.", icon: "message", permission: "integrations.read", keywords: ["qr", "whaileys", "evolution", "instancia"] },
      { href: "/super-admin/suporte", label: "Central de suporte", description: "Chamados, prioridades, notas e respostas rápidas.", icon: "lifebuoy", permission: "support.read", keywords: ["chamado", "ticket", "atendimento"] },
      { href: "/super-admin/emails", label: "E-mails e templates", description: "Provedores, domínio, templates e histórico.", icon: "mail", permission: "integrations.read", keywords: ["resend", "brevo", "template", "dominio"] },
      { href: "/super-admin/canais", label: "Canais", description: "Estado dos canais de mensagem.", icon: "radio", permission: "integrations.read" },
    ],
  },
  {
    id: "ia", label: "Inteligência artificial",
    items: [
      { href: "/super-admin/ia", label: "Agentes e modelos", description: "Consumo, custo por agente e roteamento de modelo.", icon: "sparkles", permission: "ai.read", keywords: ["gemini", "modelo", "tokens"] },
      { href: "/super-admin/ia/prompts", label: "Prompts e playground", description: "Orientações versionadas e teste com dados fictícios.", icon: "pen", permission: "ai.read", keywords: ["prompt", "versao", "rollback", "playground"] },
      { href: "/super-admin/automacoes", label: "Automações", description: "Automações do SaaS e das contas.", icon: "zap", permission: "operations.read", keywords: ["gatilho", "regra"] },
    ],
  },
  {
    id: "integracoes", label: "Integrações",
    items: [
      { href: "/super-admin/integracoes", label: "Central de integrações", description: "Status, teste e configuração de cada provedor.", icon: "plug", permission: "integrations.read", keywords: ["api", "asaas", "google", "supabase", "vercel", "cloudflare"] },
      { href: "/super-admin/integracoes/open-finance", label: "Open Finance (Pluggy)", description: "Conexões, consentimentos e sincronizações.", icon: "bank", permission: "integrations.read", keywords: ["pluggy", "banco", "consentimento"] },
    ],
  },
  {
    id: "marketing", label: "Marketing e crescimento",
    items: [
      { href: "/super-admin/site", label: "Editor da landing page", description: "Textos, seções, SEO, versões e publicação.", icon: "layout", permission: "content.read", keywords: ["cms", "landing", "hero", "faq", "seo"] },
      { href: "/super-admin/crescimento?aba=funil", label: "Funil e campanhas", description: "Funil de conversão, UTM e campanhas.", icon: "funnel", permission: "content.read", keywords: ["utm", "campanha", "lead", "conversao"] },
    ],
  },
  {
    id: "infra", label: "Infraestrutura e segurança",
    items: [
      { href: "/super-admin/monitoramento", label: "Monitoramento", description: "Saúde, filas, webhooks e incidentes.", icon: "activity", permission: "operations.read", keywords: ["health", "fila", "webhook", "job", "incidente"] },
      { href: "/super-admin/auditoria", label: "Auditoria e segurança", description: "Ações administrativas, acessos e eventos.", icon: "shield", permission: "audit.read", keywords: ["log", "lgpd", "sessao"] },
    ],
  },
  {
    id: "admin", label: "Administração",
    items: [
      { href: "/super-admin/equipe", label: "Equipe e permissões", description: "Administradores, papéis e acessos.", icon: "key", permission: "team.manage", keywords: ["papel", "permissao", "convite", "mfa"] },
      { href: "/super-admin/configuracoes", label: "Configurações", description: "Feature flags e chamados legados.", icon: "settings", permission: "settings.manage", keywords: ["flag"] },
      { href: "/super-admin/academy", label: "Academy e checklist", description: "Treinamentos, tours e preparação para vender.", icon: "graduation", permission: "training.read", keywords: ["tour", "tutorial", "treinamento", "checklist"] },
    ],
  },
];

export const ADMIN_ITEMS: AdminNavItem[] = ADMIN_NAV.flatMap((g) => g.items);

/** Item correspondente à rota atual (o mais específico). */
export function currentAdminItem(pathname: string): { group: AdminNavGroup; item: AdminNavItem } | null {
  let best: { group: AdminNavGroup; item: AdminNavItem } | null = null;
  for (const group of ADMIN_NAV) {
    for (const item of group.items) {
      const path = item.href.split("?")[0];
      const match = path === "/super-admin" ? pathname === "/super-admin" : pathname === path || pathname.startsWith(`${path}/`);
      if (match && (!best || path.length > best.item.href.split("?")[0].length)) best = { group, item };
    }
  }
  return best;
}

/** Busca acento-insensível em páginas administrativas (nunca indexa dados de assinantes). */
export function searchAdminPages(term: string, allowed: (p: AdminPermission) => boolean): AdminNavItem[] {
  const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const t = fold(term.trim());
  const items = ADMIN_ITEMS.filter((i) => allowed(i.permission));
  if (!t) return items;
  return items.filter((i) => fold([i.label, i.description, ...(i.keywords ?? [])].join(" ")).includes(t));
}
