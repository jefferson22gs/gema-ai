import { BRAND } from "@/lib/brand";

/**
 * Menu do WhatsApp (V5 §6). Texto numerado funciona em qualquer provedor (fallback universal); o cliente responde com
 * o número ou o nome. Cada item vira um PEDIDO NATURAL para o assistente — ou seja, passa pelos mesmos agentes,
 * ferramentas, permissões e privacidade de canal; o menu não tem atalho próprio para dado nenhum.
 */
export interface MenuItem {
  n: number;
  label: string;
  /** Pedido enviado ao assistente quando o item é escolhido. null = resposta fixa (ajuda/config). */
  request: string | null;
  keywords: string[];
}

export const MENU: MenuItem[] = [
  { n: 1, label: "Minhas finanças", request: "Me dê o resumo financeiro do mês", keywords: ["financas", "finanças"] },
  { n: 2, label: "Meus bancos", request: "Como estão minhas contas bancárias e saldos?", keywords: ["bancos", "banco"] },
  { n: 3, label: "Registrar despesa", request: null, keywords: ["despesa", "gasto"] },
  { n: 4, label: "Registrar receita", request: null, keywords: ["receita"] },
  { n: 5, label: "Minha agenda", request: "Quais são meus compromissos de hoje e amanhã?", keywords: ["agenda"] },
  { n: 6, label: "Minhas tarefas", request: "Quais são minhas tarefas pendentes?", keywords: ["tarefas", "tarefa"] },
  { n: 7, label: "Meus documentos", request: "Quais documentos vencem em breve?", keywords: ["documentos", "documento"] },
  { n: 8, label: "Minhas metas", request: "Como estão minhas metas?", keywords: ["metas", "meta"] },
  { n: 9, label: "Lista de compras", request: "Mostre minha lista de compras", keywords: ["compras", "lista"] },
  { n: 10, label: "Minha família", request: "Resumo das despesas compartilhadas da família", keywords: ["familia", "família"] },
  { n: 11, label: "Minha empresa", request: "Resumo da empresa: contas a receber e a pagar", keywords: ["empresa"] },
  { n: 12, label: "Automações", request: "Quais automações e lembretes eu tenho ativos?", keywords: ["automacoes", "automações"] },
  { n: 13, label: "Relatórios", request: "Gere o relatório do mês", keywords: ["relatorios", "relatórios", "relatorio"] },
  { n: 14, label: "Configurações", request: null, keywords: ["configuracoes", "configurações", "config"] },
  { n: 15, label: "Ajuda", request: null, keywords: ["ajuda", "help"] },
];

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** "menu", "oi", "olá" (só a saudação) abrem o menu. Frases com pedido seguem direto para o assistente. */
export function isMenuRequest(text: string): boolean {
  return /^(menu|opcoes|opções|oi|ola|olá|bom dia|boa tarde|boa noite|inicio|início)[!.\s]*$/i.test(norm(text)) || norm(text) === "menu";
}

export function menuText(name?: string | null): string {
  const hello = name ? `Olá, ${name.split(" ")[0]}! ` : "Olá! ";
  const lines = MENU.map((m) => `${m.n}. ${m.label}`);
  return `${hello}Sou seu ${BRAND.name}. Escolha um número ou me peça do seu jeito:\n\n${lines.join("\n")}\n\nEx.: "gastei 45 no almoço", "marca dentista sexta às 10".`;
}

/**
 * Resolve a resposta ao menu. Só números de 1 a 15 SOZINHOS ou o nome exato de um item contam como escolha —
 * qualquer outra frase segue para o assistente normalmente (o menu nunca "rouba" um pedido).
 */
export function resolveMenuChoice(text: string): MenuItem | null {
  const t = norm(text).replace(/[.!\s]+$/, "");
  const num = /^(\d{1,2})$/.exec(t);
  if (num) return MENU.find((m) => m.n === Number(num[1])) ?? null;
  return MENU.find((m) => norm(m.label) === t || m.keywords.some((k) => norm(k) === t)) ?? null;
}

/** Resposta fixa para itens sem pedido ao assistente. */
export function staticMenuReply(item: MenuItem, appUrl: string): string {
  const site = appUrl.replace(/\/+$/, "");
  switch (item.n) {
    case 3: return "Me diga o gasto do seu jeito. Ex.: \"gastei 85 no almoço\" ou \"paguei 120 de luz no pix\".";
    case 4: return "Me diga a receita do seu jeito. Ex.: \"recebi 3500 de salário\" ou \"entrou 800 do cliente Silva\".";
    case 14: return `Preferências, privacidade do WhatsApp e notificações ficam no app: ${site}/app/configuracoes\nVínculo do WhatsApp: ${site}/app/integracoes`;
    default:
      return [
        "Posso registrar gastos e receitas, marcar compromissos, criar tarefas e lembretes, consultar metas, documentos e relatórios.",
        "Operações sensíveis pedem aprovação no app; pagamentos e transferências não são feitos pelo assistente.",
        `Exemplos e tutoriais: ${site}/app/ajuda/pedidos · Digite "menu" para ver as opções.`,
      ].join("\n");
  }
}

/** Boas-vindas após vincular o número (V5 §5). */
export function welcomeAfterLink(name: string | null, appUrl: string): string {
  const site = appUrl.replace(/\/+$/, "");
  const first = name ? `, ${name.split(" ")[0]}` : "";
  return [
    `✅ Pronto${first}! Este número agora fala com o seu ${BRAND.name}.`,
    "",
    "Experimente:",
    "• \"gastei 45 no almoço\"",
    "• \"marca reunião amanhã às 15h\"",
    "• \"me lembra de pagar o aluguel todo dia 5\"",
    "• \"como estão minhas metas?\"",
    "",
    `Digite "menu" a qualquer momento. Seu painel: ${site}/app`,
    "Dica: instale o app na tela inicial do celular (menu do navegador → \"Adicionar à tela de início\").",
  ].join("\n");
}
