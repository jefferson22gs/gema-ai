/** Comunicação pública conservadora: código testado não equivale a integração homologada. Sem segredos ou env. */
export type Availability = "available" | "configuration" | "beta" | "validation" | "soon";
export const AVAILABILITY: Record<Availability, string> = {
  available: "Disponível", configuration: "Requer configuração", beta: "Beta", validation: "Em homologação", soon: "Em breve",
};
export interface CommercialFeature {
  id: string; name: string; description: string; benefit: string; module: string;
  status: Availability; dependencies: string[]; plan: string;
  demo: string | null; cta: { label: string; href: string };
}
const beta = (id: string, name: string, description: string, benefit: string, module: string, demo: string | null = "/demo"): CommercialFeature => ({
  id, name, description, benefit, module, status: "beta", dependencies: ["Conta autenticada; limites do plano"],
  plan: "Incluído no plano único; limites de uso na página do plano", demo,
  cta: { label: demo ? "Explorar demonstração" : "Conhecer recursos", href: demo ?? "/recursos" },
});
const external = (id: string, name: string, description: string, benefit: string, module: string, dependencies: string[]): CommercialFeature => ({
  id, name, description, benefit, module, status: "validation", dependencies,
  plan: "Inclusão no plano não implica ativação da integração", demo: null, cta: { label: "Ver disponibilidade", href: "/recursos" },
});
export const COMMERCIAL_FEATURES: CommercialFeature[] = [
  beta("financas", "Finanças pessoais", "Receitas, despesas, contas manuais, categorias, orçamento e importação CSV/OFX.", "Entenda o que entrou, o que saiu e o que ainda precisa de atenção.", "Finanças"),
  beta("cartoes", "Cartões e parcelas", "Faturas por ciclo, limites e simulação de novas compras parceladas.", "Veja o compromisso dos próximos meses antes de decidir.", "Finanças"),
  beta("planejamento", "Metas e planejamento", "Metas, dívidas, fluxo projetado e indicador educacional de saúde financeira.", "Transforme seus registros em um plano mais claro.", "Finanças"),
  beta("agenda", "Agenda e lembretes", "Compromissos, conflitos de horário, lembretes recorrentes e agenda pública.", "Reserve atenção para o dia, não para lembrar de tudo.", "Organização"),
  beta("tarefas", "Tarefas e hábitos", "Tarefas, etapas, prioridades, prazos, comentários e acompanhamento de hábitos.", "Saiba qual é o próximo passo e acompanhe sua constância.", "Organização", null),
  beta("compras", "Compras e viagens", "Listas compartilhadas, planejamento de viagem, roteiro e orçamento.", "Organize os detalhes antes de sair de casa.", "Organização", null),
  beta("documentos", "Documentos organizados", "Pastas, pesquisa textual, permissões, anexos e alertas de vencimento.", "Encontre o que importa sem procurar em várias conversas.", "Documentos", null),
  beta("assistente", "Assistente e memória", "Conversas com ferramentas autorizadas e memória opcional controlada pelo titular.", "Dê contexto ao seu assessor sem abrir mão do controle.", "Inteligência"),
  beta("automacoes", "Automações e insights", "Briefings, regras, lembretes e alertas baseados nos seus registros.", "Configure o que precisa acompanhar e receba avisos pelos canais disponíveis.", "Inteligência", null),
  beta("familia", "Organização familiar", "Convites, divisão de despesas, listas e permissões em ambiente compartilhado.", "Compartilhe a organização, não toda a sua vida privada.", "Família", null),
  beta("empresa", "Gestão empresarial", "CRM, propostas, contas a pagar e receber, fornecedores e DRE gerencial.", "Acompanhe seu negócio sem misturar o dinheiro da empresa com o pessoal.", "Empresa", null),
  beta("patrimonio", "Visão patrimonial", "Cadastro de ativos e passivos, patrimônio líquido e liquidez informada.", "Enxergue seus bens e compromissos na mesma visão.", "Finanças", null),
  external("whatsapp", "WhatsApp central", "Um número oficial para todos, com identificação por vínculo e contexto separado.", "Converse pelo WhatsApp sem conectar seu número pessoal por QR Code.", "Integrações", ["Número oficial pareado", "Provedor e canal homologados"]),
  external("open-finance", "Open Finance", "Conexão autorizada de contas, saldos e transações, somente para leitura.", "Reúna as informações disponibilizadas por seus bancos.", "Integrações", ["Conta e contrato Pluggy", "Homologação bancária"]),
  external("google", "Google Agenda, Gmail e Drive", "Conectores de agenda, contatos, sugestões de boletos e importação de arquivos.", "Aproxime as ferramentas que já fazem parte da sua rotina.", "Integrações", ["Google OAuth", "Verificação dos escopos", "Seleção de arquivos do Drive em desenvolvimento"]),
  external("cobrancas", "Cobranças PIX e boleto", "Adaptador Asaas com confirmação explícita e conciliação por webhook.", "Organize cobranças a partir dos títulos do negócio.", "Empresa", ["Credenciais Asaas", "Homologação de cobrança"]),
  external("fiscal", "Organização fiscal", "Rascunho validado de NFS-e e preparação de documentos para o contador.", "Prepare os dados do serviço com mais organização.", "Empresa", ["Provedor fiscal", "Certificado e cadastro fiscal", "Emissão real não habilitada"]),
  external("pesquisa", "Pesquisa com fontes", "Estrutura de pesquisa com citações verificáveis e tratamento de respostas sem fonte.", "Busque referências sem confundir estimativa com informação confirmada.", "Inteligência", ["Grounding do provedor", "Homologação da ferramenta de pesquisa"]),
];
export const FEATURE_GROUPS = ["Finanças", "Organização", "Documentos", "Inteligência", "Família", "Empresa", "Integrações"] as const;
export const COMMERCIAL_FAQ = [
  ["O que é o App Assessor?", "Uma plataforma para reunir organização financeira, agenda, tarefas, documentos e gestão familiar ou empresarial. O assistente ajuda a executar ações autorizadas sobre os seus registros."],
  ["Como funciona a inteligência artificial?", "O assistente interpreta o pedido e usa ferramentas do sistema. Os valores financeiros são calculados pelo sistema, não inventados pela IA. Recursos de IA estão em beta."],
  ["Preciso instalar um aplicativo?", "Não. Acesse pelo navegador. Também é possível instalar a PWA na tela inicial do celular, sem baixar um aplicativo de loja."],
  ["Posso usar pelo WhatsApp?", "A arquitetura de número único está implementada, mas o canal de produção ainda está em homologação. A conversa desta página é uma simulação, não um atendimento ativo."],
  ["Preciso conectar meu WhatsApp por QR Code?", "Não. Quando o canal estiver disponível, você envia um código temporário ao número oficial para vincular sua conta. Só a administração conecta o número central."],
  ["Posso enviar áudio para registrar despesas?", "O processamento de áudio está implementado, em beta e sujeito aos limites de IA. O uso pelo WhatsApp depende da ativação desse canal."],
  ["Posso enviar fotos de comprovantes?", "A extração de campos está em beta. Revise os dados antes de registrar uma despesa; uma imagem nunca autoriza um pagamento."],
  ["Posso conectar meus bancos?", "A integração Pluggy está em homologação. Você pode usar contas manuais e importar CSV/OFX sem conectar um banco."],
  ["O App Assessor movimenta meu dinheiro?", "Não. Pagamentos bancários, transferências, investimentos e contratação de crédito não são executados pelo assistente."],
  ["Quais bancos são suportados?", "A lista depende dos conectores disponibilizados pelo provedor contratado. Nenhuma instituição é anunciada como disponível antes da homologação."],
  ["Preciso conectar um banco para usar?", "Não. O controle financeiro manual funciona independentemente do Open Finance."],
  ["Meus dados são privados?", "O sistema aplica isolamento por conta e workspace, permissões e armazenamento privado de documentos. Compartilhamento depende das suas escolhas; nenhum sistema oferece risco zero."],
  ["Posso compartilhar com minha família?", "O ambiente familiar permite convites, despesas e listas compartilhadas. Está incluído no plano único; o limite de pessoas por espaço aparece na página do plano."],
  ["Cada familiar tem acesso individual?", "Sim. Cada pessoa utiliza uma conta própria, com permissões. Os dados pessoais não se tornam compartilhados automaticamente."],
  ["Posso usar na minha empresa?", "Os módulos empresariais em beta incluem CRM, propostas, títulos financeiros, fornecedores e DRE gerencial, separados da organização pessoal."],
  ["Posso organizar clientes?", "Sim, o CRM em beta permite organizar clientes e oportunidades, acompanhar etapas e preparar propostas."],
  ["Posso emitir notas fiscais?", "Ainda não há emissão fiscal de produção homologada. O sistema prepara rascunhos; autorização de notas exige provedor e cadastro fiscal adequados."],
  ["Posso criar cobranças?", "O adaptador de PIX e boleto está implementado, mas o serviço depende da homologação Asaas. A demonstração não gera cobranças reais."],
  ["Posso integrar Google Agenda?", "O conector está implementado. A ativação depende da configuração e verificação do aplicativo Google; consulte a disponibilidade antes de contratar por esse recurso."],
  ["Posso criar automações?", "Há modelos de regras, lembretes e alertas em beta. Entrega por e-mail, WhatsApp ou push depende da configuração, consentimento e disponibilidade de cada canal."],
  ["Como funciona a memória?", "Você pode habilitar, consultar, corrigir e apagar informações que o assistente deve lembrar. A memória é separada por titular e workspace."],
  ["Existe período de teste?", "Sim. O prazo vigente aparece na página do plano e vem da configuração oficial; o teste não exige cartão. A demonstração pública é gratuita e não precisa de cadastro."],
  ["Preciso cadastrar cartão?", "Não para testar nem para usar a demonstração. Nenhuma cobrança é feita sem que você contrate a assinatura, e o pagamento só é ativado com o provedor homologado."],
  ["Como funciona o plano?", "Há um único plano mensal, sem fidelidade, com todos os módulos. Preço e limites vêm da configuração oficial. Uma integração incluída pode estar em homologação; seu status é informado separadamente."],
  ["Posso cancelar?", "As condições vigentes estão nos Termos de Uso e na área de assinatura. Não presumimos reembolso ou garantia além do que estiver contratado."],
  ["Posso exportar meus dados?", "Há exportação de dados do titular em Configurações e relatórios financeiros nos formatos disponíveis. O acesso respeita as permissões da conta."],
  ["Como instalo no iPhone?", "Abra o site no Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. A disponibilidade de notificações depende da versão do iOS e da permissão concedida."],
  ["Como instalo no Android?", "Abra o site no Chrome e escolha Instalar aplicativo ou Adicionar à tela inicial no menu do navegador."],
  ["Substitui contador ou consultor financeiro?", "Não. O App Assessor é uma ferramenta de organização e informação; não substitui profissionais regulamentados nem oferece rentabilidade garantida."],
  ["Como falo com o suporte?", "Use a página Contato para consultar os canais publicados. Para sua privacidade, não envie senhas ou informações bancárias por canais não verificados."],
] as const;
