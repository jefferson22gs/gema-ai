import { ADMIN_ITEMS, type AdminNavItem } from "./navigation";

/**
 * Assistente de ajuda administrativa (V7 §31): responde com base na documentação do próprio painel, sem IA externa,
 * sem executar operações e sem dados de clientes. Indica a tela certa, o tour e quando há dependência externa.
 */
export interface HelpAnswer { answer: string; href: string; tour: string | null; external?: string }

const FAQ: { keys: string[]; answer: string; href: string; tour: string | null; external?: string }[] = [
  { keys: ["whatsapp", "qr", "numero", "conectar", "whaileys"], answer: "O número central é conectado pela administração: WhatsApp → aba Conexão → Conectar, e leia o QR com o celular do chip central (Aparelhos conectados). O assinante nunca conecta o WhatsApp pessoal.", href: "/super-admin/whatsapp?aba=conexao", tour: "/super-admin/whatsapp", external: "Exige a instância do motor configurada no servidor (WHAILEYS_*)." },
  { keys: ["cortesia", "gratis", "liberar"], answer: "Abra Clientes, clique no nome da conta e use “Conceder cortesia”: informe os dias, a justificativa e digite CONFIRMAR. Fica na auditoria e não gera cobrança nem receita.", href: "/super-admin/clientes", tour: "/super-admin/clientes" },
  { keys: ["teste", "trial", "estender", "prazo"], answer: "Em Clientes, abra a conta em teste e use “Estender teste” (1 a 90 dias), com justificativa.", href: "/super-admin/clientes?filtro=teste", tour: "/super-admin/clientes" },
  { keys: ["webhook", "rejeitado", "401", "assinatura invalida"], answer: "Webhook rejeitado normalmente é a segurança funcionando: a chamada não passou na validação de autenticidade. Só preocupa se for um provedor seu — então confira se o segredo do webhook é igual nos dois lados. Veja Monitoramento → Webhooks.", href: "/super-admin/monitoramento", tour: "/super-admin/monitoramento" },
  { keys: ["landing", "site", "headline", "pagina inicial", "faq", "seo", "banner"], answer: "Editor da landing page: edite textos, seções, FAQ e SEO, salve o rascunho e publique. Qualquer versão pode ser restaurada. O preço vem do plano oficial.", href: "/super-admin/site", tour: "/super-admin/site" },
  { keys: ["pluggy", "open finance", "banco", "extrato"], answer: "Open Finance usa a Pluggy, somente leitura. As credenciais e o segredo do webhook ficam no servidor; a tela Open Finance mostra a situação e as conexões (sem extratos).", href: "/super-admin/integracoes/open-finance", tour: "/super-admin/integracoes/open-finance", external: "Bancos reais exigem contrato pago com a Pluggy." },
  { keys: ["gemini", "gasto", "custo ia", "tokens", "consumo"], answer: "O consumo do Gemini por agente e modelo está em Agentes e modelos; o custo total do mês aparece em Financeiro e em Custos.", href: "/super-admin/ia", tour: "/super-admin/ia" },
  { keys: ["assinante", "clientes", "contas", "usuarios"], answer: "Clientes lista todas as contas com situação, teste e uso. Assinaturas mostra só quem paga, quem está em teste e a inadimplência.", href: "/super-admin/clientes", tour: "/super-admin/clientes" },
  { keys: ["preco", "21,90", "valor", "plano"], answer: "O plano único fica em Plano e cupons. Para mudar o preço, use Assinaturas → Alterar preço: a mudança é versionada e vale só para novas assinaturas.", href: "/super-admin/assinaturas", tour: "/super-admin/assinaturas" },
  { keys: ["asaas", "cobranca", "pagamento", "checkout"], answer: "A cobrança usa o Asaas. Configure ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN e ASAAS_ENV no servidor, teste em sandbox e só depois produção.", href: "/super-admin/integracoes", tour: "/super-admin/integracoes", external: "Exige conta no Asaas." },
  { keys: ["email", "resend", "dominio", "dkim"], answer: "E-mails usam o Resend: chave de envio no servidor e domínio verificado (DKIM/SPF) no painel do Resend.", href: "/super-admin/emails", tour: "/super-admin/emails" },
  { keys: ["mfa", "2 fatores", "dois fatores", "seguranca", "senha"], answer: "Cadastre seu código em Configurações da conta e depois exija para todos em Equipe e permissões.", href: "/super-admin/equipe", tour: "/super-admin/equipe" },
  { keys: ["equipe", "administrador", "papel", "permissao", "convidar"], answer: "Equipe e permissões: adicione pessoas (com conta criada) escolhendo o papel com o menor acesso necessário.", href: "/super-admin/equipe", tour: "/super-admin/equipe" },
  { keys: ["mrr", "arr", "receita", "faturamento", "margem", "lucro"], answer: "MRR é a receita mensal recorrente das assinaturas pagas; ARR é o MRR × 12. Receita, custos e margem detalhados estão em Financeiro SaaS.", href: "/super-admin/financeiro", tour: "/super-admin/financeiro" },
  { keys: ["vender", "checklist", "comecar", "lancar"], answer: "O checklist “Preparando a plataforma para começar a vender” na Academy mostra o estado real de cada item e onde resolver.", href: "/super-admin/academy", tour: "/super-admin/academy" },
];

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function answerHelp(question: string, items: AdminNavItem[] = ADMIN_ITEMS): HelpAnswer | null {
  const q = fold(question);
  if (q.trim().length < 3) return null;
  let best: { score: number; a: (typeof FAQ)[number] } | null = null;
  for (const a of FAQ) {
    const score = a.keys.reduce((t, k) => t + (q.includes(fold(k)) ? k.length : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { score, a };
  }
  if (best) return { answer: best.a.answer, href: best.a.href, tour: best.a.tour, external: best.a.external };
  const page = items.find((i) => q.split(/\s+/).some((w) => w.length > 3 && fold([i.label, i.description, ...(i.keywords ?? [])].join(" ")).includes(w)));
  return page ? { answer: `${page.label}: ${page.description}`, href: page.href, tour: page.href.split("?")[0] } : null;
}
