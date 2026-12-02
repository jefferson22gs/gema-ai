/**
 * Conteúdo dos tours guiados do Owner Control Center. Cada passo destaca um elemento REAL marcado com
 * `data-tour="<anchor>"` (âncora estável, nunca classe CSS). Se a âncora não existir para este administrador
 * (permissão, tela vazia, mobile), o passo é pulado com aviso. Tours só ensinam: nenhum passo executa ação.
 */
export interface TourStep {
  /** Rota onde o passo acontece (o tour navega até ela). */
  route: string;
  /** Valor de data-tour do elemento destacado; null = passo central sem destaque. */
  anchor: string | null;
  title: string;
  /** O que é e para que serve. */
  body: string;
  /** Onde clicar / como preencher / resultado esperado / cuidado. */
  how?: string;
  caution?: string;
}

export interface TourDef {
  id: string;
  title: string;
  steps: TourStep[];
}

const S = (route: string, anchor: string | null, title: string, body: string, how?: string, caution?: string): TourStep => ({ route, anchor, title, body, how, caution });

export const TOURS: Record<string, TourDef> = {
  inicial: {
    id: "inicial",
    title: "Tour completo do Control Center",
    steps: [
      S("/super-admin", "sidebar", "Menu e categorias", "O menu lateral reúne tudo em 8 categorias. Clique no nome da categoria para recolher ou abrir.", "No celular, o menu abre pelo botão ☰ no topo. No computador, use “Recolher” no rodapé para ganhar espaço."),
      S("/super-admin", "exec-summary", "Visão executiva", "Os números principais do negócio no período escolhido: receita recorrente, assinantes, testes, cadastros e conversão.", "Troque o período nos botões acima dos indicadores. Quando não há base para calcular, aparece “sem dados” — nunca um zero inventado."),
      S("/super-admin", "exec-revenue", "Indicadores de faturamento", "MRR é a receita mensal recorrente das assinaturas pagas ativas. Cortesia e teste não entram na receita.", "Para o detalhe financeiro (ARR, inadimplência, custos), abra Financeiro SaaS."),
      S("/super-admin/clientes", "clients-table", "Clientes", "Lista de contas com situação, teste, cortesia e uso. E-mail e telefone aparecem mascarados.", "Clique no nome para abrir o perfil 360° da conta."),
      S("/super-admin/assinaturas", "subs-tabs", "Assinaturas", "Ativas, em teste, pagamentos e inadimplência do plano único de R$ 21,90.", "Use as abas para trocar a visão."),
      S("/super-admin/assinaturas?aba=testes", "subs-trials", "Períodos de teste", "Quem está testando e quando o teste termina.", "Para estender um teste, abra o cliente e use “Estender teste”, sempre com justificativa."),
      S("/super-admin", "quick-actions", "Ações rápidas", "Atalhos para as tarefas mais comuns do dia a dia.", undefined, "Ações que mudam a conta de um cliente sempre pedem confirmação e justificativa, e ficam na auditoria."),
      S("/super-admin/whatsapp", "wa-tabs", "Central WhatsApp", "O número único que atende todos os assinantes: conexão, clientes vinculados, filas e segurança.", "Só o administrador pareia o número central. O assinante nunca conecta o WhatsApp pessoal por QR."),
      S("/super-admin/integracoes", "integrations-list", "Integrações", "Cada provedor com finalidade, situação e instruções. O teste de conexão é só leitura.", "As chaves ficam no servidor; o painel nunca mostra uma chave completa."),
      S("/super-admin/ia", "ai-usage", "Agentes de IA", "Consumo e custo por agente e modelo, e o roteamento de modelos.", "Orientações dos agentes ficam em “Prompts e playground”, com versão e restauração."),
      S("/super-admin/custos", "costs-summary", "Custos", "Receita, custo estimado e margem do mês, por plano e por cliente em alerta.", "Ajuste as taxas dos provedores conforme as faturas reais."),
      S("/super-admin", "attention", "Alertas", "A central de atenção mostra só o que pede ação, com impacto e recomendação.", "Marque como “em análise” ou “resolvido” depois de tratar."),
      S("/super-admin/monitoramento", "monitoring-health", "Monitoramento", "Saúde do banco, filas, notificações, webhooks e IA, em linguagem simples.", undefined, "Rejeição de webhook por assinatura inválida normalmente é a segurança funcionando, não uma falha."),
      S("/super-admin/auditoria", "audit-table", "Segurança e auditoria", "Toda ação administrativa fica registrada e não pode ser alterada nem apagada.", "Filtre por categoria para investigar."),
      S("/super-admin/site", "site-editor", "Editor da landing page", "Edite textos, seções, FAQ e SEO do site sem mexer em código, com rascunho, prévia, publicação e restauração.", undefined, "O preço do site vem sempre do plano oficial: não é editável aqui."),
      S("/super-admin", "search", "Busca global", "Ctrl+K abre a busca de telas e configurações. Ela não procura dados de clientes.", "Digite palavras como “cortesia”, “Pluggy” ou “MRR”."),
      S("/super-admin/configuracoes", "settings-flags", "Configurações", "Liga e desliga recursos da plataforma (feature flags), com auditoria.", undefined, "Desligar uma flag afeta todos os clientes imediatamente."),
      S("/super-admin/academy", "academy-tracks", "Central de treinamento", "Trilhas, checklist para começar a vender e todos os tours por tela.", "Você pode reiniciar este tour a qualquer momento pelo ícone ? no topo."),
    ],
  },
  "/super-admin": {
    id: "/super-admin", title: "Visão geral",
    steps: [
      S("/super-admin", "period-filter", "Escolha o período", "Todos os indicadores obedecem ao período selecionado.", "Clique em Hoje, 7 dias, 30 dias, Este mês, Mês anterior ou 12 meses."),
      S("/super-admin", "exec-summary", "Resumo executivo", "Receita, assinantes, testes, cadastros, conversão e cancelamentos.", "Passe o mouse (ou toque) no ícone ⓘ de cada indicador para ver como ele é calculado."),
      S("/super-admin", "exec-chart", "Desempenho em 12 meses", "Cadastros, conversões e receita recebida por mês, com dados reais.", "Sem dados ainda, o gráfico mostra o estado inicial — nada é inventado."),
      S("/super-admin", "health-grid", "Saúde operacional", "Situação de cada serviço essencial.", "Clique em um serviço para abrir a tela correspondente."),
      S("/super-admin", "attention", "Central de atenção", "Problemas que exigem ação, com impacto, motivo provável e recomendação.", "Use “Investigar” para abrir a tela certa e marque o andamento."),
      S("/super-admin", "quick-actions", "Ações rápidas", "Atalhos para as operações mais usadas."),
    ],
  },
  "/super-admin/clientes": {
    id: "/super-admin/clientes", title: "Clientes",
    steps: [
      S("/super-admin/clientes", "clients-search", "Pesquisar cliente", "Busque por nome ou e-mail.", "Digite e pressione Enter. O resultado mostra dados mascarados."),
      S("/super-admin/clientes", "clients-filters", "Aplicar filtros", "Ativos, em teste, inadimplentes, cancelados, suspensos, cortesia, sem WhatsApp, inativos e recentes.", "Clique em um filtro; ele vale junto com a busca."),
      S("/super-admin/clientes", "clients-table", "Abrir cadastro", "Clique no nome do cliente para abrir o perfil completo.", "O perfil tem abas: visão geral, assinatura, workspaces, utilização, integrações, suporte e auditoria."),
      S("/super-admin/clientes", "clients-export", "Exportar", "Baixe a lista atual em CSV (dados mascarados).", undefined, "A exportação fica registrada na auditoria."),
      S("/super-admin/clientes", null, "Estender teste, cortesia, suspender e reativar", "Dentro do perfil, cada ação pede confirmação e justificativa de no mínimo 10 caracteres, e fica na auditoria do cliente.", "Suspender bloqueia os recursos da assinatura, mas o titular continua acessando os próprios dados.", "Durante o treinamento nada é executado: faça a ação só quando for real."),
    ],
  },
  "/super-admin/assinaturas": {
    id: "/super-admin/assinaturas", title: "Assinaturas",
    steps: [
      S("/super-admin/assinaturas", "subs-tabs", "Abas de assinaturas", "Ativas, testes, pagamentos, inadimplência e cortesias.", "Clique em cada aba para consultar."),
      S("/super-admin/assinaturas", "subs-summary", "Resumo", "Quantidades por situação e receita recorrente."),
      S("/super-admin/assinaturas", "subs-table", "Lista", "Cada linha mostra a conta, situação e datas relevantes.", "Clique para abrir o cliente."),
      S("/super-admin/planos", "plan-form", "Plano único", "Preço, teste, limites e recursos do App Assessor Completo.", "A alteração de preço vale só para novas assinaturas e fica no histórico de versões.", "Mudança de preço nunca altera contratos existentes nem gera cobrança retroativa."),
      S("/super-admin/planos", "coupons", "Cupons", "Cupons de desconto com validade e limite de uso."),
    ],
  },
  "/super-admin/whatsapp": {
    id: "/super-admin/whatsapp", title: "WhatsApp",
    steps: [
      S("/super-admin/whatsapp", "wa-tabs", "Abas da central", "Visão geral, Conexão, Clientes, Filas, Atendimento, Configurações e Segurança."),
      S("/super-admin/whatsapp", "wa-overview", "Status", "Clientes vinculados, mensagens nas últimas 24 h, fila e falhas."),
      S("/super-admin/whatsapp", null, "Conectar o número central", "Na aba Conexão, clique em Conectar e leia o QR Code com o WhatsApp do chip central (Aparelhos conectados → Conectar aparelho).", "O QR vence em cerca de 20 segundos; se vencer, gere outro.", "Desconectar o número interrompe o atendimento de todos os assinantes."),
      S("/super-admin/whatsapp", null, "Webhook e diagnóstico", "O motor envia as mensagens para /api/webhooks/whaileys, com assinatura verificada.", "Se as mensagens não chegam, veja a aba Filas e o Monitoramento."),
      S("/super-admin/whatsapp", null, "Atendimento humano", "Assumir conversa, pausar e devolver para a IA exigem chamado autorizado pelo titular e ficam na auditoria.", undefined, "Não há vigilância de conversas: o acesso é temporário e justificado."),
    ],
  },
  "/super-admin/ia": {
    id: "/super-admin/ia", title: "Agentes e modelos",
    steps: [
      S("/super-admin/ia", "ai-usage", "Consumo por agente", "Chamadas, falhas, tokens e custo dos últimos 30 dias."),
      S("/super-admin/ia", "ai-routes", "Seleção de modelo", "Qual modelo cada agente usa por tipo de tarefa, com preço por milhão de tokens."),
      S("/super-admin/ia/prompts", "prompt-editor", "Editar orientação", "Escreva a orientação do agente e publique como nova versão.", "Use o playground com dados fictícios antes de publicar.", "Regras de segurança (isolamento, aprovação de ações críticas) não são editáveis aqui."),
      S("/super-admin/ia/prompts", "prompt-history", "Restaurar versão", "Volte para qualquer versão anterior com um clique; a troca fica na auditoria."),
    ],
  },
  "/super-admin/integracoes": {
    id: "/super-admin/integracoes", title: "Integrações",
    steps: [
      S("/super-admin/integracoes", "integrations-list", "Situação de cada provedor", "Operacional, não configurado, sandbox ou com falha, com a última verificação."),
      S("/super-admin/integracoes", "integrations-run", "Testar conexão", "Executa um teste somente leitura com a chave do servidor.", "O resultado mostra só o status, nunca a chave."),
      S("/super-admin/integracoes", null, "Configurar", "As chaves ficam nas variáveis do servidor (Vercel). Cada card explica exatamente o que é necessário.", undefined, "Nunca cole chaves em campos de texto do painel ou em conversas."),
    ],
  },
  "/super-admin/integracoes/open-finance": {
    id: "/super-admin/integracoes/open-finance", title: "Open Finance",
    steps: [
      S("/super-admin/integracoes/open-finance", "of-status", "Situação do provedor", "Ambiente (sandbox ou produção), credenciais e webhook."),
      S("/super-admin/integracoes/open-finance", "of-connections", "Conexões", "Totais por situação: ativas, com erro, consentimento expirado e revogadas.", "Somente metadados: o painel não mostra extratos, saldos nem transações."),
      S("/super-admin/integracoes/open-finance", "of-institutions", "Instituições", "Bancos mais conectados e falhas recentes de sincronização."),
    ],
  },
  "/super-admin/emails": {
    id: "/super-admin/emails", title: "E-mails",
    steps: [
      S("/super-admin/emails", "email-providers", "Provedores", "Resend (principal) e Brevo (reserva), com o remetente configurado."),
      S("/super-admin/emails", "email-templates", "Templates", "Edite assunto e texto de cada e-mail transacional, com prévia e versão.", "O layout visual é fixo e seguro; você edita o conteúdo."),
      S("/super-admin/emails", "email-history", "Histórico", "Envios dos últimos 30 dias por situação."),
    ],
  },
  "/super-admin/automacoes": {
    id: "/super-admin/automacoes", title: "Automações",
    steps: [
      S("/super-admin/automacoes", "auto-admin", "Automações do SaaS", "Regras gatilho → condições → ações para a operação do App Assessor.", "Crie a regra desligada, simule e só então ative."),
      S("/super-admin/automacoes", "auto-clients", "Automações dos clientes", "Execuções das automações criadas pelos assinantes (só contagens)."),
    ],
  },
  "/super-admin/site": {
    id: "/super-admin/site", title: "Editor da landing page",
    steps: [
      S("/super-admin/site", "site-editor", "Editar conteúdo", "Headline, chamadas, seções, FAQ e SEO.", "As alterações ficam em rascunho até você publicar."),
      S("/super-admin/site", "site-sections", "Reordenar e ocultar seções", "Use as setas para mudar a ordem e a caixa para mostrar ou ocultar."),
      S("/super-admin/site", "site-preview", "Pré-visualizar", "Veja o rascunho em desktop, tablet e celular antes de publicar."),
      S("/super-admin/site", "site-versions", "Publicar e restaurar", "Publicar troca o site imediatamente; qualquer versão antiga pode ser restaurada.", undefined, "Preço e status de recursos vêm do sistema e não podem divergir do checkout."),
    ],
  },
  "/super-admin/financeiro": {
    id: "/super-admin/financeiro", title: "Financeiro SaaS",
    steps: [
      S("/super-admin/financeiro", "fin-kpis", "MRR e ARR", "MRR é a receita recorrente mensal; ARR é o MRR × 12. Ambos só contam assinaturas pagas ativas."),
      S("/super-admin/financeiro", "fin-unit", "ARPU, LTV, CAC e churn", "Indicadores que dependem de histórico aparecem como “sem dados” até haver base."),
      S("/super-admin/financeiro", "fin-costs", "Registrar custo", "Lance faturas reais ou estimativas por provedor e mês, com câmbio identificado.", "Custo faturado substitui a estimativa no cálculo da margem."),
      S("/super-admin/financeiro", "fin-export", "Exportar relatório", "Baixe o relatório financeiro em CSV, XLSX ou PDF."),
    ],
  },
  "/super-admin/custos": { id: "/super-admin/custos", title: "Custos", steps: [S("/super-admin/custos", "costs-summary", "Resumo do mês", "Receita, custo estimado e margem."), S("/super-admin/custos", "costs-rates", "Taxas dos provedores", "Cada salvamento cria uma versão auditada.")] },
  "/super-admin/simulador": { id: "/super-admin/simulador", title: "Simulador", steps: [S("/super-admin/simulador", "sim-form", "Premissas", "Ajuste uso médio, custos fixos, impostos, churn e CAC.", "Tudo aqui é projeção, nunca resultado."), S("/super-admin/simulador", "sim-table", "Cenários", "Resultado de 100 a 100.000 assinantes, com ponto de equilíbrio."), S("/super-admin/simulador", "sim-save", "Salvar cenário", "Guarde a combinação de premissas com um nome para comparar depois.")] },
  "/super-admin/planos": { id: "/super-admin/planos", title: "Plano e cupons", steps: [S("/super-admin/planos", "plan-form", "Plano único", "Preço, teste, limites e recursos."), S("/super-admin/planos", "coupons", "Cupons", "Crie cupons com validade e limite.")] },
  "/super-admin/crescimento": { id: "/super-admin/crescimento", title: "Crescimento", steps: [S("/super-admin/crescimento", "growth-tabs", "Funil, campanhas e afiliados", "Use as abas para cada área."), S("/super-admin/crescimento", "growth-funnel", "Funil", "Visitas, cliques, cadastros e assinaturas contados de forma anônima."), S("/super-admin/crescimento", null, "Comissões", "Comissões são calculadas, mas só são pagas depois da sua aprovação.", undefined, "Não há pagamento automático de comissão.")] },
  "/super-admin/suporte": { id: "/super-admin/suporte", title: "Suporte", steps: [S("/super-admin/suporte", "support-filters", "Filtrar chamados", "Por status e prioridade."), S("/super-admin/suporte", "support-list", "Chamados", "Abra um chamado para ver o histórico, mudar status e escrever notas internas."), S("/super-admin/suporte", "support-replies", "Respostas rápidas", "Textos prontos para respostas frequentes.")] },
  "/super-admin/monitoramento": { id: "/super-admin/monitoramento", title: "Monitoramento", steps: [S("/super-admin/monitoramento", "monitoring-health", "Saúde", "Cada serviço com explicação do que significa."), S("/super-admin/monitoramento", "monitoring-dead", "Reprocessar", "Tarefas que falharam podem ser reprocessadas depois de corrigida a causa."), S("/super-admin/monitoramento", "monitoring-webhooks", "Webhooks", "Rejeições por assinatura normalmente são tentativas bloqueadas, não falhas.")] },
  "/super-admin/auditoria": { id: "/super-admin/auditoria", title: "Auditoria", steps: [S("/super-admin/auditoria", "audit-filters", "Filtros", "Período, categoria e ator."), S("/super-admin/auditoria", "audit-table", "Registros", "Imutáveis: nem o Owner consegue alterar ou apagar.")] },
  "/super-admin/equipe": { id: "/super-admin/equipe", title: "Equipe", steps: [S("/super-admin/equipe", "team-list", "Administradores", "Quem tem acesso e com qual papel."), S("/super-admin/equipe", "team-invite", "Adicionar administrador", "A pessoa precisa ter conta criada; escolha o papel com o menor acesso necessário."), S("/super-admin/equipe", "team-mfa", "2 fatores obrigatório", "Ative só depois de cadastrar o seu próprio código em Configurações da conta.", undefined, "Sem o seu código cadastrado, você ficaria sem acesso.")] },
  "/super-admin/configuracoes": { id: "/super-admin/configuracoes", title: "Configurações", steps: [S("/super-admin/configuracoes", "settings-flags", "Feature flags", "Ligue e desligue recursos com auditoria.")] },
  "/super-admin/academy": { id: "/super-admin/academy", title: "Academy", steps: [S("/super-admin/academy", "academy-checklist", "Preparando para vender", "Checklist com o estado real de cada item."), S("/super-admin/academy", "academy-tracks", "Trilhas e tours", "Retome treinamentos e abra o tour de qualquer tela.")] },
  "/super-admin/canais": { id: "/super-admin/canais", title: "Canais", steps: [S("/super-admin/canais", null, "Canais de mensagem", "Situação dos canais e QR administrativo legados; a gestão principal está em WhatsApp.")] },
  "/super-admin/ia/prompts": { id: "/super-admin/ia/prompts", title: "Prompts", steps: [S("/super-admin/ia/prompts", "prompt-editor", "Editor", "Orientação do agente, publicada como versão."), S("/super-admin/ia/prompts", "prompt-playground", "Playground", "Teste com dados fictícios: nada é gravado nem enviado."), S("/super-admin/ia/prompts", "prompt-history", "Histórico", "Restaure qualquer versão.")] },
};

export function tourFor(route: string): TourDef | null {
  return TOURS[route] ?? null;
}
