# Changelog

## [Não lançado]

### Super Admin controla todas as integrações
- Liga e desliga cada integração (Gemini, Google, Resend, Brevo, Asaas, Mercado Pago, Pluggy, Evolution, Whaileys,
  Meta) direto na Central de Integrações, com efeito real em até 30 segundos e sem deploy. Desligar não apaga dados nem
  credenciais; pagamentos já em andamento continuam sendo confirmados.
- WhatsApp → Conexão mostra Evolution e Whaileys lado a lado: escolher o motor principal, gerar QR ou código de 8
  dígitos, reiniciar só aquela sessão, ligar/desligar e desconectar (com confirmação). Tudo auditado.
- Configurações da plataforma pelo painel: número público do WhatsApp e provedor principal de e-mail.

### WhatsApp central e Mercado Pago (homologação)
- Evolution `appassessor` configurada como motor principal em produção; respostas, vínculos e reenvios só usam o motor escolhido.
- Mercado Pago em sandbox isolado: checkout hospedado, webhook autenticado e reconciliação consultando o provedor. O Asaas continua sendo a cobrança vigente.

### Owner Control Center (novo Super Admin)
- Menu lateral em 8 categorias (visão executiva, clientes e comercial, comunicação, IA, integrações, marketing,
  infraestrutura, administração), recolhível, com favoritos, busca Ctrl+K e versão para celular. Fim do menu horizontal.
- Visão geral com período, indicadores explicados (usuário × workspace × assinante), gráficos com dados reais, saúde
  dos serviços, central de atenção (só o que pede ação) e ações rápidas.
- Clientes 360°: filtros, busca, exportação mascarada e ações com justificativa e confirmação (estender teste,
  cortesia, suspender, reativar, revogar sessões), tudo na auditoria. Nenhuma ação cobra o cliente.
- Assinaturas, preço versionado (vale só para novas assinaturas), financeiro do negócio com custos faturados e
  estimados, simulador com impostos, churn e custo de aquisição, e relatórios em CSV, XLSX e PDF.
- Editor da landing page sem código (rascunho, prévia, publicação e restauração), funil anônimo sem cookies de
  rastreamento, campanhas com UTM e afiliados com comissão só após aprovação manual.
- Suporte com prioridades, notas internas e respostas rápidas; prompts versionados com playground fictício;
  automações do SaaS; equipe com 7 papéis e 2 fatores opcional para administradores; auditoria que não pode ser
  alterada nem apagada.
- Tour guiado completo e um tour por tela, Academy com checklist “Preparando para vender” calculado com evidência
  real, assistente de ajuda e PWA administrativa separada.

### Plano único: App Assessor Completo
- Um único plano, **App Assessor Completo**, R$ 21,90 por mês, mensal e sem fidelidade, com todos os módulos:
  finanças, agenda, tarefas, documentos, família, empresa, automações e assistente. Teste de 14 dias sem cartão.
- Os planos Essencial, Premium, Família e Business saíram de venda. Ficam guardados para histórico; nenhuma
  assinatura paga foi alterada e ninguém foi cobrado. Testes em andamento passaram para o plano único.
- Página do plano e página inicial mostram um card único com preço, limites de uso e tudo o que está incluído.
  O cadastro não pede mais escolha de plano.
- Super Admin: novo **Simulador** com receita, custo e margem de 100 a 100.000 assinantes, usando o preço vigente,
  as taxas de "Custos e margem" e o uso médio medido (ajustável).

### Nova página inicial (V6, em andamento)
- Página inicial redesenhada: abertura com prévia de conversa por abas (identificada como demonstração ilustrativa),
  antes e depois, como funciona o WhatsApp de número único, os assessores, todas as funcionalidades com o status de
  cada uma (Beta ou Em homologação), briefing de exemplo, família e empresa, instalação no celular, segurança,
  planos com os valores vigentes e 30 perguntas frequentes.
- Novo cabeçalho com menu no celular e rodapé institucional. Nada é anunciado como disponível antes de estar homologado.
- Super Admin: conectar, desconectar o número central e revogar vínculos agora exige o perfil de super administrador.

### Revisão local das aprovações V5 (em implementação)
- Aprovação pelo app exige contexto de painel; a opção interna `viaApp` não basta se a origem for WhatsApp.
- O resumo do link respeita RLS, vínculo atual e workspace ativo; vínculo revogado não permite consultar nem consumir.
- A exigência de aprovação no app nasce junto com a operação, sem janela entre duas transações.
- Regressões cobrem tentativas indevidas e dois cliques simultâneos. Revisão independente interrompida pela API;
  este lote ainda não foi publicado e não representa homologação completa da V5.

### App Assessor: número único no WhatsApp e aprovação segura
- Nome oficial **App Assessor**, slogan "Seu assessor pessoal, financeiro e empresarial, sempre com você."
- Um único número de WhatsApp atende todos os assinantes. Vínculo em 1 clique: o app abre o WhatsApp com a mensagem
  e o código prontos; é só enviar. Depois, boas-vindas com exemplos e um menu com 15 opções ("menu" a qualquer hora).
- Quem ainda não tem conta e manda mensagem recebe uma orientação de cadastro (no máximo 1 vez por dia), sem dado.
- Operações sensíveis pedidas no WhatsApp (ex.: salvar contato, excluir categoria) chegam com um link de aprovação:
  abre no app, exige login, vale 15 minutos e uma vez só. Responder "sim" no WhatsApp não aprova essas operações.
- Categorias próprias: crie, renomeie e exclua pela conversa (excluir move os lançamentos para "Outros").
- Super Admin: central do WhatsApp (status, conexão do número, clientes vinculados, filas, segurança) e Central de
  Integrações com teste de conexão — sem exibir conversas nem chaves.

### Correções de confiabilidade e privacidade (revisão HML-02)
- Webhooks do WhatsApp, Resend e Open Finance: o registro de "já recebido" e o efeito agora gravam juntos. Uma
  falha no meio não faz mais o evento ser descartado como repetido na reentrega.
- Se a resposta do assistente não sai no WhatsApp, só a resposta é reenviada (a ação não é executada de novo).
- Se um atendente assume a conversa enquanto a IA ainda responde, a IA não executa nada nem envia resposta.
- Quitar a fatura do cartão marca as parcelas daquela fatura como gasto realizado.
- Lembrete mensal criado no dia 31 volta ao dia 31 depois de fevereiro (antes ficava preso no 28).
- Arquivos de documentos apagados (inclusive ao excluir conta ou workspace) também saem do armazenamento.
- A exportação dos seus dados inclui comentários, notas e ações do assistente feitas por você.
- Visitantes sem login não conseguem mais chamar funções internas do banco.
- Com um atendente na conversa, responder "sim" no WhatsApp não aprova mais uma ação pendente da IA.
- Um documento não pode mais apontar para o arquivo de outra pessoa no armazenamento.

### Rebranding: App Assessor
- O produto passa a se chamar **App Assessor** — *Sua vida. Sua inteligência. Tudo conectado.* (appassessor.com.br,
  desenvolvido pela Código Base). Logotipo e ícones oficiais do kit, paleta navy/azul/verde, tipografia Inter.
- Atualizados: site, login e cadastro, painel, Super Admin, assistente, mensagens do WhatsApp, PWA e ícones,
  e-mails, relatórios em PDF, SEO e imagem de compartilhamento, termos, privacidade, telas de erro, 404 e carregamento.
- Nenhuma funcionalidade removida. Nomes técnicos (tabelas, variáveis, instância do WhatsApp) não mudaram.
- Contas novas: assistente se chama "Assessora" (renomeável). Nome escolhido antes continua o mesmo.
- Código de vínculo do WhatsApp agora começa com APP-; códigos antigos GEMA- seguem válidos.
- Detalhes em `docs/BRAND.md`.

### Cobranças e assinatura (Asaas)
- Cobranças (`/app/cobrancas`): gerar PIX ou boleto para um título a receber da empresa, com confirmação explícita;
  valor e cliente vêm do título (não podem ser alterados no pedido). A baixa só acontece quando o Asaas confirma o
  pagamento, sem duplicar; estorno reabre o título. O Asaas não envia nada ao seu cliente automaticamente.
- Assinatura do App Assessor pelo Asaas: checkout, troca de plano que só vale após o pagamento do novo valor.
- Tudo pronto em contrato; uso real depende da conta Asaas (BLK-06).

### Gmail e Google Drive
- Boletos do Gmail: ao conectar o Gmail (permissão só de leitura, pedida apenas para este recurso), o GEMA procura
  linhas digitáveis válidas (dígitos verificadores conferidos) nos e-mails recentes e anexos PDF e **sugere** contas a
  pagar. Nada é lançado nem pago sozinho: você confirma ou descarta. Do e-mail, só o mínimo é guardado (nunca o corpo).
- Google Drive: base para importar um arquivo escolhido para Documentos com as mesmas regras do upload (tipo pelo
  conteúdo, 10 MB, limite do plano). O seletor de arquivos na tela ainda falta (DRV-02).
- Exige configurar o Google Cloud e, no caso do Gmail, verificação do app e avaliação CASA pelo Google (BLK-07).

### Resposta em áudio
- Botão "Ouvir" nas respostas do assistente: o áudio fala exatamente o texto já respondido (sem inventar nada),
  respeita a flag de áudio, o limite do plano e entra no custo de IA. Requer a chave do Gemini (BLK-04).

### Status de entrega no WhatsApp
- Avisos enviados pelo WhatsApp registram se foram entregues, lidos ou falharam (Meta e Evolution), sempre só
  avançando o estado e só depois de verificar a assinatura do webhook.

### Pesquisa com fontes
- Regra de pesquisa preparada: o GEMA só apresentará resultado de busca com fontes devolvidas pelo provedor, a maior
  parte do texto atribuída a elas e sem links inventados; sem provedor, responde "não configurado". O agente de
  pesquisa continua desligado até haver provedor com fontes (BLK-04/BLK-13).

### Segurança da conta
- Anti-replay: mensagem de WhatsApp com data de mais de 24 h (ou no futuro) não é processada, mesmo com assinatura
  válida — um corpo antigo capturado não vira ação depois que a proteção contra duplicidade expira.
- Feature flags com efeito real: desligar um canal de WhatsApp, o Open Finance, o áudio, a extração de documentos ou
  o push no Super Admin passa a desligar de fato; flags sem adaptador aparecem como "sem efeito".
- `RATE_LIMIT_FAIL_CLOSED=true` faz o limitador recusar em vez de liberar se o banco cair.
- Verificação em duas etapas (`/app/configuracoes/seguranca`): ative com o aplicativo autenticador (QR ou chave),
  o código passa a ser pedido a cada novo login; remover exige ter digitado o código nesta sessão. Sem o 2º fator,
  nenhuma tela, ação ou API responde, mesmo com a senha certa.
- Encerrar sessões em outros aparelhos (perdeu o celular? sai de todos de uma vez).
- **Segurança**: o redirecionamento após o login aceitava `/app//dominio-externo`; agora só caminhos internos bem formados.

### Ata de reunião e app nativo
- Ata de reunião → tarefas (`/app/tarefas/reuniao`): cole a ata ou transcrição, confira decisões e itens de ação
  (responsável e prazo como "até sexta" ou "15/12") e escolha o que vira tarefa. Tarefas privadas, decisões nas
  notas, reenviar a mesma ata não duplica. O GEMA não entra em reuniões nem grava ninguém.
- App nativo preparado: configuração Capacitor segura (só HTTPS, sem depuração) e checklist das lojas em
  `docs/MOBILE_APPS.md`. Nenhum build gerado nem publicado (BLK-12).

### Verificação adicional — documentos do canal
- Extrato CSV/OFX enviado pelo WhatsApp é guardado em Documentos e a resposta traz o link para a prévia de importação
  no painel; nada é lançado sem a sua confirmação. Arquivos em Latin-1 (bancos brasileiros) são lidos corretamente.
- Duas entregas concorrentes da mesma mensagem deixam apenas um documento e um objeto no Storage.
- Gestor do mesmo workspace não lê nem altera o documento privado de outro titular.
- Evidência: `tests/db/channel-documents.test.ts` (2 testes); pipeline completo aprovado com 583 testes unitários/integração e 50 E2E, lint, tipos e build sem erros.

### 26/11/2026 — Prompt mestre V3.0
- Push de `7009035` (Whaileys) e `a6bb4d6` (Evolution 2.3.7) para `origin/main`.
- Sistema de continuidade: `CLAUDE.md`, `IMPLEMENTATION_STATUS.md` (backlog com IDs), `EXECUTION_PLAN.md`, `BLOCKERS.md`.
- Benchmark público do Meu Assessor (`docs/COMPETITOR_ANALYSIS.md`) e matriz de funcionalidades (`docs/FEATURE_MATRIX.md`).
- Motor financeiro determinístico (`src/server/finance/engine.ts`): resultado sem dupla contabilização, faturas, parcelas,
  limite, simulador de compra, metas, fluxo de caixa com hipóteses, dívidas (bola de neve/avalanche), recorrências, saúde financeira.
- Migration `finance_core`: tipos/estados ampliados de transação, cartões, faturas, metas, dívidas, recorrências detectadas,
  regras de categorização, patrimônio; trigger que impede vínculo entre workspaces.
- **Correção**: resumo do mês e orçamento contavam despesas canceladas e projetadas; agora só pagos/conciliados/pendentes,
  com reembolso abatendo.
- Central de Aprovações (backend): risco 1–4 por ferramenta, risco 4 bloqueado também no banco, aprovação vinculada ao hash
  exato dos argumentos, expiração, rejeição auditada.
- 13 agentes especializados com roteamento determinístico e escopo de ferramentas por agente.
- Novas ferramentas: cartões, compra parcelada, "posso comprar?", fluxo de caixa, metas, saúde financeira, automações.

### 27/11/2026
- Telas: Finanças → Cartões, Fluxo de caixa (gráfico, saúde financeira, recorrências), Metas e dívidas; Central de Aprovações;
  navegação mobile com GEMA AI central e página Mais.
- Fila persistente (`system_jobs`) com dedupe, backoff exponencial, dead-letter e recuperação de lock, rodando no cron.
- Open Finance (somente leitura): `BankProvider` + Pluggy (contrato da doc oficial: `/v2/transactions` por cursor, webhook
  `X-Pluggy-Signature`), sincronização idempotente via fila, varredura diária, Central de Bancos e Consentimentos, revogação
  que exclui o item no provedor, widget oficial `pluggy-connect-sdk` (CSP liberada só para `connect.pluggy.ai`).
  Ferramenta de IA `bank_balances` informa a data do saldo (não finge tempo real).
- Vinculação do WhatsApp pelo fluxo V3: código `GEMA-XXXX-XXXX` gerado no painel e enviado pelo usuário ao número oficial
  (uso único, 15 min, bloqueio após 5 falhas/h por número, conflito com outra conta, troca de número, auditoria).
- Privacidade do canal: saldos, limites e projeções ocultos no WhatsApp por padrão; titular escolhe o que pode aparecer.
- Papéis ampliados (Proprietário, Administrador, Gestor, Financeiro, Contador, Colaborador, Familiar, Visualizador),
  permissões por módulo × ação aplicadas no banco (políticas restritivas + override individual), workspace profissional.
- Convites com token de uso único (7 dias, preso ao e-mail), e-mail de convite, página `/convite/[token]`, tela Membros.
- **Segurança**: redirecionamento pós-login restrito a caminhos internos conhecidos.
- Central de Conversas (`/app/conversas`): modos IA automática, atendimento humano, copiloto (sugere sem enviar) e IA pausada,
  com troca atômica (`lock_version`) que impede IA e humano de responderem ao mesmo tempo; notas internas; ações executadas.
- Acesso do suporte às conversas só com autorização do titular no chamado, justificativa, prazo curto e auditoria por leitura.
- Webhooks de WhatsApp agora só verificam e enfileiram (2xx imediato); o processamento roda na fila com retry/dead-letter.
- Planos SaaS editáveis no Super Admin (preço mensal/anual, teste, limites, recursos, visibilidade) com auditoria antes/depois;
  cupons (percentual ou valor fixo, validade, usos, plano e ciclo) e add-ons que somam limites. Novo plano Business.
- Entitlements aplicados no servidor: WhatsApp (ingestão), Open Finance (+ limite de conexões), automações (limite) e
  convites (equipe + limite de membros). Recursos essenciais e dados do usuário nunca são bloqueados.
- **Correção**: `/planos` tinha preços fixos no código; agora lê do banco. Workspace acompanha o plano da assinatura.
- `/demo` público: cenário fictício sinalizado (finanças, cartões com simulador, metas e dívidas, agenda e conversa
  roteirizada) calculado pelo motor financeiro real, sem banco, sem IA e sem nenhuma requisição externa.
- Landing V3: agentes especializados, Open Finance somente leitura, família e empresa, garantias de segurança e chamada
  para a demonstração. Removidos "14 dias" fixo e nome real do exemplo; teste impede métricas/preços inventados.
- Importação de extratos OFX (1.x/2.x) e CSV de bancos brasileiros (`/app/financas/importar`): prévia antes de gravar,
  ids estáveis (FITID ou hash), reimportação e períodos sobrepostos sem duplicar, Latin-1 aceito, linhas inválidas listadas.
- Regras de categorização aprendidas: ao corrigir a categoria em Lançamentos com "lembrar", a regra passa a valer para
  importações e novos lançamentos do mesmo estabelecimento (respeita despesa/receita; regras excluíveis).
- Relatório mensal (`/app/financas/relatorios`) com exportação PDF, XLSX e CSV gerados sem dependências externas,
  sob RLS e permissão `reports.export`, auditado.
- **Segurança**: exportação CSV de lançamentos não protegia contra fórmulas (`=`, `+`, `-`, `@`); agora neutraliza, e o
  XLSX grava texto sempre como texto.
- Patrimônio (`/app/financas/patrimonio`): bens com valor informado e data, saldos bancários, contas registradas,
  dívidas e compras de cartão não pagas, com liquidez, avisos (saldo não informado, avaliação antiga, possível dupla
  contagem) e fotografias mensais automáticas. Conta ligada a banco conectado entra pelo saldo do banco, sem somar os
  lançamentos de novo; pagar fatura não altera o patrimônio. Agente Patrimônio ativo com `net_worth` e `register_asset`.
- `Idempotency-Key` genérica (tabela `idempotency_keys`) no upload de documentos e na conexão de bancos: reenvio após
  queda de rede não duplica; corpo diferente com a mesma chave é recusado. Upload passa a respeitar add-ons de storage.
- Agenda pública de agendamento (`/agendar/[endereço]`, configurada em Agenda → Agenda pública): grade semanal com até
  dois períodos por dia, duração, folga, antecedência e janela; o visitante vê só horários livres (sem detalhes da agenda),
  reserva concorrente nunca duplica, o compromisso entra na agenda e o dono é notificado; cancelamento por link.

### 29/11/2026
- Tarefas: Kanban (A fazer · Em andamento · Concluída) com seletor acessível, visões Hoje / Próximos 7 dias / Atrasadas
  no fuso do usuário, checklist, dependência entre tarefas (sem ciclos) e comentários carregados sob demanda.
  Regras no banco: concluir exige checklist completo e dependência concluída; etapa e conclusão ficam sempre em sincronia.
- **Correção**: o botão de concluir tarefa escondia falhas; agora mostra o motivo (ex.: checklist pendente).
- Ferramenta de IA `add_checklist_item`.
- Listas de compras (`/app/compras`): compartilhadas com a família por padrão (ou privadas), várias de uma vez
  ("2 kg arroz, leite x2"), item pendente igual não duplica (soma quantidade), quem marcou fica registrado, comprados
  podem ser limpos; visualizador só lê. Ferramenta de IA `add_shopping_items` ("adiciona leite na lista do mercado").
- **Correção**: a tela Membros mostrava nome vazio para os outros membros (a política do perfil só libera o próprio).
  Nova função `member_display_name` expõe apenas o nome, e só entre quem compartilha workspace.
- Família (`/app/familia`): despesas compartilhadas divididas igualmente, por valores ou por percentuais (motor
  determinístico em centavos, soma sempre exata), saldos "quem deve a quem" só nas relações em que você participa,
  acertos registrados por quem pagou e confirmados por quem recebeu. Cada pessoa só lança o que ela mesma pagou.
- Hábitos (`/app/habitos`): diários ou semanais com meta, sequência atual e recorde (o dia de hoje em aberto não
  quebra a sequência), mapa dos últimos 14 dias clicável, constância de 30 dias. Ferramenta de IA `log_habit`.

### 30/11/2026
- Permissões individuais na tela Membros: o titular marca o que cada pessoa pode fazer (consultar/registrar despesas
  compartilhadas, finanças compartilhadas, tarefas, compromissos, compras, documentos, relatórios). Gravação só pela função
  validada e auditada `set_member_permissions`; autoedição e escalada para gestão de membros por não-proprietário bloqueadas.
- Novos módulos de permissão `shared_expenses` e `shopping`. **Privilégio mínimo**: Familiar não tem mais escrita no
  financeiro por padrão; registra despesas divididas pelo módulo próprio, sem acesso ao financeiro pessoal.
- GEMA Command: busca global (Ctrl+K / ⌘K ou botão Buscar) em lançamentos, tarefas, projetos, compromissos, contatos,
  documentos, conversas, automações, listas, hábitos e telas — sob RLS, com termo literal e limite de requisições.
- Tema "do sistema" (além de escuro e claro), acompanhando o aparelho em tempo real.
- **Correção**: o botão de tema podia ser clicado antes de o JavaScript carregar e o clique se perdia (teste E2E
  intermitente). Agora fica inerte até a página hidratar.
- Pedidos com várias ações viram um plano (AI-05): passos com status, dependência entre passos (um passo que depende de
  outro que falhou não é executado), rastreio por `trace_id`, reenvio sem duplicar e cancelamento dos passos restantes
  pela Central de Aprovações.
- Roteamento de modelo por agente e tipo de tarefa (AI-07), configurável no Super Admin (IA e custos), com preço por
  modelo; uso de IA registra agente e tarefa; painel de custo, falhas e latência por agente nos últimos 30 dias.
- Custos e margem (SAAS-03): custos de provedores configuráveis e versionados no Super Admin (cotação do dólar, e-mail,
  WhatsApp, Open Finance, armazenamento, infra fixa, taxa do gateway), custo e margem por cliente e por plano no mês, e
  alertas de margem baixa/negativa e de IA dominante. Cálculo puro e testado; valores iniciais são estimativas a confirmar.
- Super Admin (ADM-01): feature flags editáveis com efeito real (planos de IA, roteamento, agenda pública, cadastro),
  orientação dos agentes versionada com rollback (complementa, nunca substitui as regras de segurança; a versão usada fica
  registrada em cada resposta) e saúde do sistema medida pelo banco (filas, notificações, webhooks, IA).
- Notificações push: ativar/desativar por aparelho em Configurações (permissão só no clique; orientação para iPhone
  instalar o app na tela inicial). Inscrição validada no servidor (só serviços de push conhecidos, até 10 aparelhos).
- "O que posso pedir ao GEMA?" (`/app/ajuda/pedidos`): exemplos por agente, cada um ligado a uma ação real; tocar leva
  a frase ao assistente para revisar antes de enviar. Inclui o que a IA não faz.
- Adaptador Belvo apenas como interface (não implementado, sem dados simulados).
- GEMA Memory (`/app/memoria`): o titular ensina, corrige, fixa, exporta e apaga o que a GEMA lembra. Memória é só do
  titular e do workspace (nem administradores veem), recusa senhas/cartões/CPF, entra na conversa apenas com memória
  ativada e mostra quando cada item foi usado. Busca vetorial aguarda provedor de embeddings (BLK-04).
- CRM (`/app/crm`, workspaces empresa/profissional): leads e clientes, pipeline com estágios configuráveis (Perdido exige
  motivo, Ganho transforma lead em cliente, histórico de mudanças), propostas numeradas com itens e total recalculados no
  banco e mudanças de status auditadas. Visualizador e contador leem; colaborador edita só com permissão individual.
- Financeiro da empresa (`/app/empresa/financeiro`): contas a pagar e a receber com baixa parcial idempotente, estorno,
  centros de custo e DRE gerencial por competência ou caixa. Separado do financeiro pessoal dos membros.
- Agente Negócio ativo: ferramentas de pipeline, busca e cadastro de lead, contas vencidas, título a pagar/receber e DRE.
- **Correção**: valores com ponto de milhar sem centavos ("3.000", "1.200") eram lidos como R$ 3,00 / R$ 1,20 em
  lançamentos pela IA e formulários. Agora seguem o formato brasileiro.
- Matriz comparativa revisada (`docs/FEATURE_MATRIX.md`) com teste, diferencial e limitação por item.
- Documentos: pastas (com subpastas), novos tipos (CNH, garantia, seguro, passaporte, veículo, impostos, saúde), vencimento
  com aviso antecipado e de vencido (uma vez por janela, só ao dono) e busca por nome, título e conteúdo sem acento.
- Viagens (`/app/viagens`): roteiro, orçamento por categoria × gasto real (lançamentos vinculados, sem duplicar), checklist
  e participantes. O GEMA não reserva nem compra nada.
- Regras personalizadas (`/app/automacoes/regras`): quando → condições → ações, com simulação que não altera dados,
  versões, limite por hora/dia e proteção contra laço entre regras. Gatilhos: saldo baixo, gasto acima da média, cartão
  perto do limite, meta atingida, documento vencendo e tarefa vencida.
- Insights (`/app/insights`): achados com origem, fórmula e confiança; dispensar ou virar tarefa.
- Contas e transferências (`/app/financas/contas`): carteira, conta corrente e poupança com saldo inicial; transferência
  entre contas próprias (também pela IA: "transferi 500 da Nubank pra Caixa") não conta como despesa nem receita.
- **Correção**: a lista de lançamentos e a consulta da IA somavam transferências e pagamentos de fatura como receita.
- **Segurança**: exportação CSV de lançamentos não checava a permissão de exportar relatórios nem tinha limite de
  requisições; agora checa, limita e avisa quando corta em 500 linhas.
- **Correção**: a tela de Compras decidia quem edita pela permissão de tarefas; agora usa a de compras, como o banco.
- **Correção**: o custo por cliente ignorava mensagens de WhatsApp do Meta Cloud e do Whaileys.
- **Correção**: sugestões do copiloto e extração de documentos usavam IA sem respeitar o limite do plano nem entrar no custo.
- Modelo de automação "Orçamento no limite": avisa quando uma categoria chega a 80% do orçamento e de novo ao estourar,
  uma vez por mês em cada limiar (também pela conversa: "me avisa quando o orçamento chegar a 80%").
- **LGPD**: "Exportar meus dados" agora inclui todas as áreas (hábitos, compras, família, memórias, patrimônio, metas,
  cartões, bancos, viagens, insights, uso de IA etc.), descobertas automaticamente, sem segredos, e links para baixar
  cada arquivo enviado. Antes ficavam de fora cerca de 30 tabelas e os arquivos.
- **LGPD**: excluir a conta de um colaborador não apaga mais clientes, propostas, títulos, itens de compras, comentários e
  roteiros que ele criou no workspace da equipe; a autoria fica como "ex-membro". Os dados pessoais dele continuam
  sendo apagados.
- Consentimento de memória da IA e de notificações push registrado com versão a cada concessão e revogação.
- Expurgo por retenção pronto (conversas além do prazo do workspace, IPs, tentativas de vinculação, corpo de webhooks,
  itens excluídos há 30 dias; respeita retenção legal de documentos). Nasce **desligado**: ligar no Super Admin após
  revisão jurídica dos prazos.
- **Correção crítica**: "Exportar meus dados" e "Excluir conta" falhariam no banco real (o mesmo parâmetro era usado
  como id e como texto na auditoria). Encontrado ao testar os handlers de rota de verdade.
- **Segurança**: webhooks de Open Finance, cobrança e e-mail com limite por IP e bloqueio após 20 falhas de assinatura;
  callbacks de login limitados; redirecionamento pós-login aceita só caminhos internos bem formados.
- Super Admin: jobs mortos da fila visíveis (sem o conteúdo, que pode ter dados pessoais) com botão de reprocessar
  auditado; tela de erro própria do painel.
- Documentos pelo WhatsApp: PDF ou TXT enviado ao GEMA vai para Documentos (privado), com confirmação na conversa.
  O tipo é conferido pelo conteúdo, valem o limite do plano e as permissões; reenvio do provedor não duplica.
- Rascunho de NFS-e validado pelo sistema (CPF/CNPJ, código de serviço, ISS em centavos, retenção), também pela
  conversa. **Nenhuma nota é emitida**: a emissão depende de provedor fiscal e certificado digital (BLK-08).
- Documentação: ERD, rotas, API, modelo de ameaças, LGPD (a revisar por jurídico), custos, integrações e manuais.

### 20/11/2026
- Canal Whaileys com botões ✅ Confirmar/Cancelar (`7009035`).
- Evolution 2.3.7 compartilhada: token da instância e `x-evo-secret` (`a6bb4d6`).

### 19/11/2026
- Fundação SaaS, RLS, motor de IA, integrações (e-mail, WhatsApp, Google), painel, Super Admin, PWA, CI e docs
  (`501404c`, `74610c2`, `d27854d`, `ea30830`).
