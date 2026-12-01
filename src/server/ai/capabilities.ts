import { AGENTS } from "./agents";
import { TOOLS, type AgentKey } from "./tools";

/**
 * "O que posso pedir ao App Assessor?" (UX-05). Cada exemplo declara a ferramenta que o atende; um teste garante que a
 * ferramenta existe e pertence ao agente — assim a central nunca promete o que o sistema não faz.
 */
export interface CapabilityExample {
  say: string;
  tool: string;
  note?: string;
}

export interface CapabilityTrack {
  agent: AgentKey;
  title: string;
  examples: CapabilityExample[];
}

export const TRACKS: CapabilityTrack[] = [
  { agent: "finance", title: "Finanças do dia a dia", examples: [
    { say: "gastei 85 no almoço e 40 de combustível", tool: "create_expense", note: "Registra as duas despesas de uma vez." },
    { say: "quanto gastei este mês?", tool: "list_transactions" },
    { say: "comprei uma TV de 3 mil em 10x no cartão", tool: "create_card_purchase", note: "Pede confirmação antes de gravar." },
    { say: "posso comprar um notebook de 4.800 em 6x?", tool: "simulate_purchase", note: "Simula no limite e nas próximas faturas." },
    { say: "como fica meu saldo nos próximos 30 dias?", tool: "cashflow_forecast" },
    { say: "quero juntar 10 mil para viajar até dezembro", tool: "create_goal" },
    { say: "como está minha saúde financeira?", tool: "financial_health" },
    { say: "qual o saldo dos meus bancos?", tool: "bank_balances", note: "Só com banco conectado; informa a data do saldo." },
  ] },
  { agent: "secretary", title: "Agenda e contatos", examples: [
    { say: "marca reunião com a Ana amanhã às 10", tool: "create_calendar_event", note: "Avisa se houver conflito." },
    { say: "tenho horário livre na sexta à tarde?", tool: "check_availability" },
    { say: "como está meu dia?", tool: "get_day_briefing" },
    { say: "lembra de pagar o aluguel dia 5 às 9h", tool: "create_reminder" },
    { say: "salva o contato João +55 11 91234-5678", tool: "create_contact", note: "Pede confirmação antes de salvar." },
  ] },
  { agent: "productivity", title: "Tarefas, hábitos e compras", examples: [
    { say: "cria tarefa enviar proposta até sexta", tool: "create_task" },
    { say: "adiciona 'revisar valores' no checklist da proposta", tool: "add_checklist_item" },
    { say: "concluí a tarefa enviar proposta", tool: "complete_task" },
    { say: "marquei academia hoje", tool: "log_habit" },
    { say: "adiciona leite e 2 kg de arroz na lista do mercado", tool: "add_shopping_items" },
  ] },
  { agent: "wealth", title: "Patrimônio", examples: [
    { say: "qual é o meu patrimônio?", tool: "net_worth" },
    { say: "cadastra meu carro de 60 mil", tool: "register_asset", note: "Valor que você informa, não avaliação de mercado." },
  ] },
  { agent: "automations", title: "Rotinas automáticas", examples: [
    { say: "me manda um resumo todo dia às 7h", tool: "create_automation" },
    { say: "me avisa quando o orçamento de uma categoria chegar a 80%", tool: "create_automation", note: "Avisa em 80% e de novo ao estourar, uma vez por mês." },
  ] },
  { agent: "documents", title: "Documentos", examples: [
    { say: "procura o contrato do aluguel", tool: "search_documents" },
  ] },
  { agent: "business", title: "Empresa (workspace empresarial)", examples: [
    { say: "cadastra o lead Ana Souza da Padaria Sol, proposta de 3 mil", tool: "crm_create_lead" },
    { say: "como está meu pipeline?", tool: "crm_pipeline_summary" },
    { say: "o que tenho a receber vencido?", tool: "biz_list_overdue" },
    { say: "lança conta a pagar de 1.200 do aluguel da sala, vence dia 10", tool: "biz_create_title" },
    { say: "qual o resultado da empresa este mês?", tool: "biz_dre", note: "DRE gerencial calculada pelo sistema." },
  ] },
];

/** O que a IA NÃO faz (transparência). */
export const LIMITS = [
  "Não faz transferências, PIX nem pagamentos: no máximo deixa um lembrete para você fazer no banco.",
  "Não inventa valores: números vêm dos seus lançamentos, bancos conectados ou do motor de cálculo.",
  "Ações sensíveis (contatos, compras parceladas, convites) só acontecem depois da sua confirmação.",
];

export function tracksWithAgents() {
  return TRACKS.map((t) => {
    const a = AGENTS.find((x) => x.key === t.agent)!;
    return { ...t, agentName: a.name, agentTitle: a.title, examples: t.examples.filter((e) => TOOLS.has(e.tool)) };
  });
}
