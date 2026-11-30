# Manual do usuário — GEMA AI

Guia simples de cada tela do painel. Descreve apenas o que existe hoje na interface. Quando uma integração ainda não foi configurada pela equipe, a tela mostra **"Não configurado"** — isso é normal e não significa erro seu.

> Inventário técnico das telas: `docs/ROUTES.md`.

## Primeiros passos

1. **Crie sua conta** em `/cadastro` ou entre em `/entrar`. Esqueceu a senha? Use `/recuperar-senha`.
2. **Configuração inicial** (`/app/onboarding`): informe como quer ser chamado, seu fuso horário (usado para entender "amanhã às 10"), o nome do assistente e como vai usar (só para você, com a família ou também para o seu negócio). Se escolher família ou negócio, dê um nome ao workspace compartilhado. Você também pode ativar o briefing diário às 07:00. Clique em **Concluir e abrir o painel**.
3. **Workspaces**: no topo da tela há um seletor de workspace (Pessoal, Família, Profissional ou Empresa) com o botão **Trocar**. Seu workspace pessoal é só seu; ninguém mais o vê.

### Navegação

- **Computador**: menu lateral com todos os módulos; no topo, **Buscar** (Ctrl+K), seletor de workspace, sino de **Notificações**, botão de tema e **Sair**.
- **Celular**: barra inferior com **Início · Finanças · GEMA AI · Agenda · Mais**. Em **Mais** ficam todos os outros módulos.
- **Compartilhar ou não**: ao criar itens em um workspace de família ou empresa, eles são privados por padrão. Marque **"Compartilhar com o workspace"** (ou opção equivalente) quando quiser que os outros vejam.

---

## Início (`/app`)

- Saudação com a data de hoje e o campo **"O que posso fazer por você?"**, que envia sua pergunta direto ao assistente.
- **Indicadores**: Compromissos hoje, Pendências (com aviso de atrasadas), Gasto do mês e Contas a vencer (7 dias). Clique em cada um para abrir o módulo.
- **Briefing do dia**: fatos tirados dos seus registros. O que não tem dado aparece como "Sem dados". Link **Detalhes** abre Briefings.
- **Mini calendário** do mês com marcação nos dias que têm compromissos.
- **Próximas ações**: tarefas atrasadas, compromissos de hoje, tarefas do dia e contas a vencer.
- **Insights**: sugestões geradas por regras sobre os seus dados (não são fatos).

## Assistente (`/app/assistente`)

- Escreva no campo **Mensagem**. **Enter** envia; **Shift+Enter** quebra a linha.
- **Microfone**: grave um áudio e envie (o áudio só é processado quando você envia). O navegador pedirá permissão de microfone.
- Ações sensíveis (salvar contato, compra parcelada, convite etc.) aparecem com os botões **Confirmar** e **Cancelar**: nada acontece antes da sua confirmação.
- Cada pedido mostra o status real de execução.
- Se a IA não estiver configurada, aparece o aviso **"Gemini: Não configurado"**.
- O assistente **não faz** PIX, transferências ou pagamentos.

### O que posso pedir (`/app/ajuda/pedidos`)

Abra em **Ajuda → O que posso pedir ao GEMA?**. São exemplos agrupados por área (Finanças do dia a dia, Agenda e contatos, Tarefas/hábitos/compras, Patrimônio, Rotinas automáticas, Documentos). Toque num exemplo para levá-lo ao assistente e revisar antes de enviar. Exemplos que exigem confirmação mostram o aviso "Pede sua confirmação antes de executar". No fim há a lista **"O que a GEMA não faz"**.

Exemplos reais da tela: "gastei 85 no almoço e 40 de combustível", "marca reunião com a Ana amanhã às 10", "cria tarefa enviar proposta até sexta", "marquei academia hoje", "adiciona leite e 2 kg de arroz na lista do mercado", "qual é o meu patrimônio?", "me manda um resumo todo dia às 7h", "procura o contrato do aluguel".

## Busca global (Ctrl+K)

- Pressione **Ctrl+K** (ou **⌘K** no Mac), ou clique em **Buscar** no topo.
- Digite pelo menos 2 letras: aparecem lançamentos, tarefas, projetos, compromissos, contatos, documentos, conversas, automações, listas de compras, hábitos e telas do sistema.
- **↑ ↓** navegam, **Enter** abre, **Esc** fecha.

## Finanças (`/app/financas`)

Aviso da tela: organização financeira pessoal, não constitui consultoria financeira. As abas ficam no topo:

| Aba | O que você faz |
|---|---|
| **Visão geral** | Registrar **Novo lançamento** (tipo, descrição, valor, data, categoria — ou "Automática (Outros)" —, forma: Pix, Débito, Crédito, Dinheiro, Boleto, Transferência; status Pago/Pendente; vencimento). Opção "Compartilhar com membros deste workspace". Lista de **Contas a vencer (15 dias)**. |
| **Bancos** | **Conectar banco** via Open Finance (Pluggy, somente leitura), **Sincronizar**, **Reconectar** e **Revogar acesso**. Conexões de teste aparecem como "Sandbox (dados de teste)". Conectar é opcional. Sem configuração: "Open Finance: Não configurado". |
| **Lançamentos** | Lista com filtro (Todos, Despesas, Receitas) e busca por descrição; **Marcar como pago**; mudar categoria com a opção **lembrar** (cria uma regra para próximos lançamentos); excluir. |
| **Importar** | Enviar **arquivo do extrato (OFX ou CSV)**, escolher se valores positivos no CSV são entradas (extrato de conta) ou compras (fatura de cartão) e, opcionalmente, vincular a uma conta. Você confere a **prévia** e clica em **Importar N lançamento(s)**. Reimportar o mesmo período não duplica. Lista de **Regras de categorização**. |
| **Cartões** | **Cadastrar cartão** (nome, final com 4 dígitos, limite, dia do fechamento e do vencimento). **Nova compra no cartão** (descrição, valor total, parcelas, data, categoria). **Registrar pagamento** da fatura. Limites, faturas e parcelas são calculados pelo sistema. |
| **Fluxo de caixa** | Saldo projetado (estimativa, não garantia), próximas movimentações, indicador educacional de saúde financeira (não é score de crédito; aparece após um mês completo) e recorrências detectadas com **Confirmar**, **Quero cancelar** ou **Não é recorrente**. Botão **Analisar lançamentos**. |
| **Orçamentos** | **Definir limite** mensal por categoria e acompanhar gasto real × limite. |
| **Metas e dívidas** | **Nova meta** (nome, objetivo, prazo) com quanto guardar por mês; adicionar valor à meta. **Cadastrar dívida** (credor, tipo, saldo, juros % a.m., mínimo). **Comparar estratégias**: bola de neve (menor saldo primeiro) × avalanche (maior juros primeiro). Simulação educacional. |
| **Patrimônio** | **Cadastrar bem** (nome, tipo, valor, data da avaliação) e atualizar o valor. Ativos, passivos, patrimônio líquido e evolução (fotografia automática no dia 1 de cada mês). |
| **Relatórios** | Resumo mensal com exportação em **PDF, Excel (XLSX) e CSV**. Se o seu papel não permite exportar, aparece "Sem permissão". |

## Agenda (`/app/agenda`)

- Visões **dia**, **semana** e **mês**, com botões **Anterior**, **Hoje** e **Próximo**.
- **Novo compromisso**: título, data, início, fim, local. Opções **Manter mesmo com conflito** e **Compartilhar com o workspace**. Conflitos nunca são ignorados silenciosamente.
- Compromissos compartilhados mostram a etiqueta "Compartilhado". É possível cancelar um compromisso.
- Botão **Agenda pública** leva à próxima tela.

### Agenda pública (`/app/agenda/publica`)

- Crie até **3 páginas de agendamento**. Campos: título, endereço do link (ex.: `joana-consultoria`), descrição (opcional), duração, folga entre reuniões, antecedência mínima, até quantos dias à frente e **Página ativa (aceitando reservas)**.
- Compartilhe o link `/agendar/<seu-endereço>`: a pessoa vê **apenas horários livres**, nunca os detalhes da sua agenda, e o compromisso entra direto na sua agenda.
- **Próximos agendamentos** lista nome, e-mail, horário e observação de quem reservou.
- Quem reservou recebe um link para cancelar (`/agendar/cancelar`), que exige um clique de confirmação.

## Tarefas (`/app/tarefas`) e Projetos (`/app/projetos`)

- Modo **Lista** ou **Kanban** (colunas A fazer, Em andamento, Concluída). Filtro de situação: Abertas, Concluídas, Todas.
- **Nova tarefa**: título, notas, prazo, hora, prioridade (Baixa, Média, Alta, Urgente), projeto e **Compartilhar com o workspace**.
- Em cada tarefa: concluir/reabrir, **Mover** de estágio, **Detalhes** com checklist (**Novo item do checklist** → **Adicionar**), **Depende de** outra tarefa e **Comentários**. Uma tarefa com itens de checklist pendentes ou dependência aberta não pode ser concluída.
- **Projetos**: crie com nome, descrição e prazo; **Ver tarefas** abre as tarefas do projeto.

## Hábitos (`/app/habitos`)

- **Novo hábito**: diário ou semanal (com meta de 1 a 7 vezes por semana). Em workspace compartilhado, opção **Visível para o workspace**.
- Botão **Marcar hoje** / **Feito hoje** e grade dos **últimos 14 dias** (clique num dia para marcar ou desfazer; datas futuras não podem ser marcadas).
- A sequência conta dias (ou semanas que bateram a meta) seguidos; hoje ainda em aberto não quebra a sequência. **Arquivar** remove o hábito da lista. Só quem criou o hábito registra nele.

## Compras (`/app/compras`)

- **Nova lista** (nome) com a opção **Só para mim (não compartilhar)**.
- **Adicionar itens** em linha livre (ex.: "2 kg arroz, leite x2, café").
- Toque no item para **marcar como comprado** — os outros membros veem quem marcou. **Limpar comprados** e **Arquivar lista**.

## Família (`/app/familia`)

Disponível em um workspace de família (crie em Configurações e convide em Membros).

- **Registrar despesa que você pagou**: descrição, valor, data, como dividir (**Igualmente**, **Valores exatos** ou **Percentuais**) e participantes.
- **Seus saldos**: quem deve a quem — você só vê relações em que participa.
- **Registrar pagamento** (acerto, com observação como "Pix") e **Confirmar recebimento** por quem recebeu. **Acertos aguardando confirmação** ficam em destaque.
- **Despesas compartilhadas**: histórico; quem registrou ou pagou pode excluir.

## Contatos (`/app/contatos`)

**Novo contato**: nome, telefone no formato internacional (ex.: +55 11 91234-5678), e-mail, empresa, etiquetas e notas. Contatos vindos do Google mostram a etiqueta "Google Contatos". Seus contatos não são usados para treinar IA nem para marketing.

## Documentos (`/app/documentos`)

- **Enviar documento**: PDF, JPG, PNG, WEBP ou TXT de até 10 MB, com tipo (Comprovante, Boleto / fatura, Contrato, Documento pessoal, Outro).
- **Extrair**: a IA propõe valores e datas para **você revisar** (só com a IA configurada).
- **Abrir** gera um link que expira em 60 segundos. Ícone de lixeira para excluir.
- Sem armazenamento configurado: "Armazenamento: Não configurado".

## Briefings (`/app/briefings`)

Briefing 360° do dia, separando **Fatos confirmados**, **Agenda**, **Finanças do mês**, **Sem dados** e **Sugestões (geradas por regras, não são fatos)**. Em **Briefings agendados**, o botão **Configurar** leva a Automações.

## Automações (`/app/automacoes`)

- **Ativar modelo**: Briefing diário, Conta a vencer, Resumo semanal, Tarefa atrasada ou Compromisso chegando. Opcional: horário local e **canais além do painel** (e-mail, WhatsApp, push).
- **Regras ativas** com **Remover**; **Execuções recentes**. Cada ocorrência executa uma única vez.
- **Lembretes**: **Novo lembrete** com título, data, hora e **Repetir** (Não repetir, Diariamente, Semanalmente, Mensalmente).
- O horário de silêncio e o desligamento de canais (em Configurações) são respeitados.

## Aprovações (`/app/aprovacoes`)

- Ações sensíveis pedidas ao assistente esperam aqui: **Aprovar e executar** ou **Rejeitar**. A aprovação vale só para a operação exatamente como descrita.
- **Pedidos com várias ações**: a GEMA monta um plano por passos; um passo que depende de outro que falhou não é executado. **Cancelar passos restantes** interrompe o plano.
- **Histórico** das decisões (auditado). Pagamentos, transferências e investimentos nunca são executados pelo assistente.

## Conversas (`/app/conversas`)

- Conversas do painel e do WhatsApp em um só lugar, com busca.
- **Modo de atendimento** por conversa: **IA automática**, **Atendimento humano** (você responde; a IA não envia nada), **Copiloto** (a IA sugere; você decide) e **IA pausada**. Humano e IA nunca respondem ao mesmo tempo.
- Nos modos humano/copiloto, escreva e clique em **Enviar resposta**.
- **Notas internas** (visíveis só para você) e **Ações executadas** na conversa.

## Membros e permissões (`/app/membros`)

Só em workspaces de família ou empresa (o pessoal é só seu).

- **Membros** com papel: Proprietário, Administrador, Gestor, Financeiro, Contador, Colaborador, Familiar, Visualizador. Quem pode gerenciar muda o papel (**Salvar**) ou **Remove** a pessoa.
- **Permissões de <nome>**: ajuste fino por capacidade (ex.: consultar/registrar despesas compartilhadas, lançar no financeiro, criar tarefas, criar compromissos, gerenciar compras, consultar/enviar documentos, exportar relatórios). **Voltar ao padrão do papel** desfaz os ajustes. "Convidar e gerenciar membros" só o proprietário concede.
- **Suas permissões neste workspace**: o que você pode ver, editar, excluir ou exportar em cada módulo.
- **Convidar pessoa** (e-mail e papel): o convite vale 7 dias e só funciona para o e-mail informado. A lista **Convites** mostra Pendente, Aceito, Revogado ou Expirado, com **Revogar**.
- Quem recebe o convite abre o link `/convite/...`, entra (ou cria conta com o e-mail convidado) e clica em **Aceitar convite**.

## Memória (`/app/memoria`)

- O que a GEMA lembra sobre você neste workspace — só você vê.
- Filtre por categoria (Preferência, Rotina, Pessoa, Objetivo, Trabalho, Saúde, Outro) e busque.
- **Fixar** (sempre considerar) ou desafixar, **Corrigir** o texto/categoria, excluir uma memória.
- **Ensinar algo à GEMA**: escreva o que lembrar (ex.: "prefiro reuniões à tarde") e a categoria → **Salvar memória**.
- **Exportar** baixa suas memórias. **Esquecer tudo**: digite ESQUECER e clique em **Apagar memórias** (não pode ser desfeito).
- Se a memória estiver desligada, aparece "Memória desativada" com link para Configurações.

## Integrações (`/app/integracoes`)

### Google Agenda e Google Contatos

**Conectar** abre a autorização do Google. Depois: **Sincronizar agora** (agenda) e **Desconectar e remover tokens**. A tela mostra a data da conexão, a última sincronização e erros. Sem configuração da equipe, aparece "Não configurado".

### WhatsApp

1. Clique em **Gerar código de vinculação**. Aparece um código no formato **GEMA-1234-5678** (uso único, expira em 15 minutos).
2. Envie esse código **do seu WhatsApp** para o número oficial da GEMA (há o link **Abrir conversa no WhatsApp** quando o número está configurado). Não compartilhe o código.
3. Pronto: o número fica "verificado".

Alternativa: em **"Prefiro receber um código no meu número"**, informe **Seu número com DDD** → **Enviar código**; digite o código de 6 dígitos recebido (vale 10 minutos, até 5 tentativas) → **Verificar**.

Depois de vinculado:
- **O que o assistente pode mostrar no WhatsApp**: Saldos, limites e projeções · Lançamentos · Documentos → **Salvar privacidade**.
- Para confirmar ações pendentes pelo WhatsApp, responda **1** (ou "sim") para confirmar e **2** (ou "não") para cancelar.
- Para trocar de número, gere um novo código e envie do número novo (o anterior é desvinculado). **Desvincular** remove o número.
- Mensagens de números não verificados são ignoradas.

Outros cartões (AgendaFácil365, Open Finance e produtos do ecossistema) aparecem como "Não configurado": ainda não há integração ativa.

## Notificações (`/app/notificacoes`)

Lembretes, briefings e alertas. Não lidas têm um ponto dourado; **Marcar todas como lidas**. Falhas em canal externo aparecem como "Falha de entrega em canal externo" (a notificação continua no painel).

## Configurações (`/app/configuracoes`)

- **Perfil e assistente**: nome, fuso horário, nome do assistente, estilo de resposta (Objetivo, Detalhado, Formal, Amigável), **canais de notificação** (E-mail, WhatsApp, Push), **silêncio** (de/até — WhatsApp e push esperam o fim do período) e permissão para o assistente usar o histórico recente da conversa (memória consentida) → **Salvar**.
- **Workspace**: seu papel, lista de membros e **Criar workspace** (Família, Profissional ou Empresa).
- **Notificações neste aparelho**: **Ativar notificações** / **Desativar neste aparelho**. No iPhone/iPad é preciso instalar o GEMA na tela inicial (Compartilhar → Adicionar à Tela de Início) e abrir por lá. Se o navegador bloqueou, libere nas configurações do site.
- **Privacidade e dados (LGPD)**: **Exportar meus dados (JSON)** e **Excluir conta** (digite EXCLUIR e clique em **Excluir definitivamente** — irreversível: apaga seus dados, documentos e os workspaces dos quais você é o único proprietário).

### Tema

O botão de tema no topo alterna entre **escuro** (padrão), **claro** e **do sistema** (segue o aparelho). A preferência fica salva neste navegador.

## Assinatura (`/app/assinatura`)

Plano atual e situação (Em teste, Ativa, Pagamento pendente, Cancelada), uso do mês (mensagens e tokens de IA), recursos do workspace e planos disponíveis. Recursos essenciais nunca são bloqueados. Enquanto a cobrança não estiver configurada, aparece "Cobrança: Não configurada".

## Ajuda (`/app/ajuda`)

Guias rápidos (primeiros passos, comandos úteis, WhatsApp, família e empresa, atalhos) e **Abrir chamado** (assunto e descrição). Marque, se quiser, a autorização para o suporte consultar os dados deste workspace por **72 horas** (acesso auditado). Sem essa marcação, a equipe não acessa seus dados.

---

## Em desenvolvimento (não commitado)

As telas abaixo existem no código em desenvolvimento, ainda não estão no menu e funcionam só em workspaces **Empresa** ou **Profissional**. Sem o módulo liberado, aparece "Sem acesso".

### CRM (`/app/crm`)

- **Pipeline por estágio** com resumo (inclui Ganho e Perdido), **Nova oportunidade** (título, cliente, estágio, valor, previsão, responsável) e **Estágios do pipeline** (**Adicionar estágio**; Ganho e Perdido fecham a oportunidade). Ao mover para perdido, informe o motivo.
- **Clientes e leads** (`/app/crm/clientes`): filtro Todos/Clientes/Leads e cadastro (tipo, nome, empresa, CPF/CNPJ, e-mail, telefone, origem, responsável, observações).
- **Detalhe do cliente**: dados, oportunidades e **propostas** (título, oportunidade, validade).
- **Proposta** (`/app/crm/propostas/<id>`): itens, desconto, totais e status (rascunho, enviada, aceita, recusada, expirada). Só rascunhos podem ser editados.

### Financeiro da empresa (`/app/empresa/financeiro`)

- Resumo: a pagar/receber em aberto e vencidos.
- Abas de **A pagar**, **A receber** e **DRE**; **Lançar título** (tipo, descrição, valor, competência, vencimento, documento, categoria, centro de custo, cliente do CRM) e **Confirmar baixa** com forma de pagamento.
- **Centros de custo** e **Categorias gerenciais** (o grupo define a linha da DRE).
- **DRE gerencial** por mês, em regime de **Competência** ou **Caixa** (**Ver DRE**).
