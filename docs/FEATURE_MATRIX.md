# Matriz de funcionalidades — Meu Assessor × App Assessor

**Revisão:** 30/11/2026, noite (V5 §11). Versões anteriores: 30/11/2026 (V4 §17) e 26/11/2026.
Releitura da home em 30/11/2026 (noite): mesmos recursos públicos (seis assessores, Open Finance leitura, agenda, tarefas, NFS-e, painel/app, família/equipe sem custo por pessoa, plano anual 12× R$ 29,90 com 7 dias de garantia). Nenhum recurso público novo.
**Evidências do concorrente:** [`COMPETITOR_ANALYSIS.md`](./COMPETITOR_ANALYSIS.md) — os códigos F1, A2 etc. remetem à seção 3 de lá (URL + trecho).
Releitura de `https://meuassessor.com/` em 30/11/2026 confirmou os recursos já catalogados; nenhum recurso público novo além dos listados.

**Lado App Assessor** (antes GEMA AI): código (`src/**`), migrations (`supabase/migrations/*.sql`), testes (`tests/**`) e `IMPLEMENTATION_STATUS.md`.

**Status permitidos:** Pendente · Implementada · Testada · Sandbox · Homologada · Bloqueada externamente.
- **Implementada:** código existe, sem teste automatizado que cubra o item.
- **Testada:** código + teste automatizado (Postgres real via PGlite, contratos de provedor com mocks).
- **Homologada:** **nenhum item**. Não há ambiente real com credenciais (ver `BLOCKERS.md`). Nada aqui é afirmado como produção.
- **Parcial:** o status reflete o que o usuário final consegue fazer; a coluna "GEMA AI" diz o que existe.

Colunas: **Diferencial** = o que o GEMA faz além do observado publicamente; **Limitação** = o que ainda falta ou depende de terceiro.

## Financeiro

| Funcionalidade do concorrente | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Open Finance somente leitura | F1 — meuassessor.com/seguranca: "cópia de leitura: saldo, extrato e faturas de cartão" | `BankProvider` + Pluggy (contrato da doc oficial, `/v2` por cursor, webhook assinado), sync idempotente na fila, `/app/financas/bancos` com consentimento e revogação; Belvo só interface | Testada | `tests/integrations/open-finance.test.ts`, `belvo-stub.test.ts` | Saldo sempre com data ("não finge tempo real"); revogação exclui o item no provedor | Conta Pluggy/sandbox (BLK-05) |
| Contas bancárias e saldos consolidados | F3 — home: "reunir saldos, extratos e faturas" | Saldo consolidado com data em Bancos; contas manuais em `/app/financas/contas` com saldo inicial, que entram no patrimônio e no fluxo | Testada | `tests/db/patrimony.test.ts`, `finance-core.test.ts`, `tests/db/accounts-transfer.test.ts` | Sem dupla contagem banco conectado × lançamentos | — |
| Extratos e importação | F4 — /como-usar: "o que caiu no extrato hoje?" | Importação OFX 1.x/2.x e CSV BR com prévia, ids estáveis, reimportação sem duplicar (`/app/financas/importar`) | Testada | `tests/unit/statement-import.test.ts`, `tests/db/statement-import.test.ts` | Funciona sem Open Finance | — |
| Cartões, faturas e parcelamentos | F5 — /financas: "Contas, cartões, faturas e parcelas, na mesma visão." · F6 — /financas: "Consulte o valor da fatura, a data de vencimento e as compras parceladas." · F7 — /financas: "registrar uma compra parcelada e acompanhar as parcelas previstas" | Cartões, faturas por ciclo, parcelas nas faturas certas, limite usado/disponível, pagar fatura não é despesa (`/app/financas/cartoes`) | Testada | `tests/unit/finance-engine.test.ts`, `tests/db/finance-core.test.ts` | Simulador "posso comprar?" no limite e nas próximas faturas | — |
| Categorias | F8 — ajuda/16141059: "criar, renomear, listar e excluir categorias conversando com o Martin" | Categorias globais; correção com "lembrar" vira regra aplicada a importações e novos lançamentos | Testada | `tests/db/statement-import.test.ts` | Aprendizado pelas correções | Criar/renomear categoria própria pela IA não existe |
| Orçamento por categoria | F9 — /financas: "Orçamento por categoria, com valor definido por você." | `/app/financas/orcamentos` com barra de progresso | Testada | `tests/db/budget-alert.test.ts`, `tests/db/automation-rules-v2.test.ts` | Modelo "Orçamento no limite" (80% e 100%, uma vez por mês por limiar) | — |
| Gráficos personalizados salvos | F10 — /financas: "criar gráficos personalizados, salvá-los no painel e no app" | Gráfico de saldo projetado, barras por categoria e relatório mensal | Implementada | — | — | Não há gráfico salvo pelo usuário no painel |
| Fluxo de caixa e projeção diária | F11 — home: "Entradas e saídas previstas para o período." · F12 — home: "Saldo de outubro, com projeção para os próximos dias." | `/app/financas/fluxo` (realizado + pendentes + faturas, com hipóteses explícitas); ferramentas `cashflow_forecast`, `simulate_purchase` | Testada | `tests/unit/finance-engine.test.ts`, `tests/db/finance-core.test.ts` | Hipóteses mostradas junto do número | — |
| Relatório PDF e Excel | F13 — /financas: "PDF para ler. Planilha para continuar o trabalho." · F14 — /como-usar: "manda um excel dos gastos por categoria" | PDF, XLSX e CSV gerados sem dependências externas, sob RLS e permissão `reports.export`, auditados | Testada | `tests/unit/report-formats.test.ts`, `tests/db/monthly-report.test.ts` | Proteção contra CSV/fórmula injection | Envio do arquivo pelo WhatsApp depende de mídia (WA-06) |
| Lançamento por texto e áudio | F15 — /financas: "Mande o almoço por mensagem, o abastecimento por áudio" | Chat e WhatsApp com várias despesas por mensagem, sem duplicar em reenvio; valores BR ("1.200", "85,90") | Testada | `tests/ai/assistant.test.ts`, `tests/unit/time-money.test.ts`, `tests/integrations/whatsapp.test.ts` | Plano multi-etapa com rastreio por ação (AI-05) | Gemini real não homologado (BLK-04) |
| Lançamento por foto | F15 — /financas: "Mande o almoço por mensagem, o abastecimento por áudio" | Extração com revisão (`/api/documents/[id]/extract`) | Implementada | `tests/integrations/evolution.test.ts` (só recebimento) | Extração nunca grava sem revisão | Conversão "um clique" em lançamento e teste da extração pendentes |
| Entrada por PDF e planilha pelo WhatsApp | F16 — home: "Texto / Áudio / Foto / PDF / Planilha" | PDF/TXT e extrato CSV/OFX enviados no WhatsApp vão para Documentos (privado), tipo pelo conteúdo, sem duplicar; extrato abre a prévia de importação no painel | Testada | `tests/integrations/whatsapp-documents.test.ts`, `tests/db/channel-documents.test.ts` | Nada é lançado sem confirmação; respeita plano e permissões | XLSX não é aceito (exportar CSV); homologação real depende do BLK-03 |
| Contas recorrentes | F17 — /financas: "Contas recorrentes e vencimentos organizados." | Detecção de recorrências (`recurring_candidates`) exibida no fluxo | Testada | `tests/unit/finance-engine.test.ts` | Sugere, não cria sozinho | Lançamento automático da recorrência não existe |
| Valores a receber | F18 — /financas: "Valores a receber acompanhados até a baixa." | Receitas pendentes; no workspace empresa, títulos a receber com baixa parcial e estorno | Testada | `tests/db/business-finance.test.ts` | Baixa idempotente, saldo mantido pelo banco | — |
| Transferência entre contas | F19 — /como-usar: "transferi 500 da Nubank pra Caixa" | `/app/financas/contas` e ferramenta `transfer_between_accounts`: duas pernas neutras, só entre contas próprias; não é despesa nem receita | Testada | `tests/db/accounts-transfer.test.ts` | Idempotente; recusa conta conectada (o extrato já traz) | Não movimenta dinheiro no banco (por política) |
| Links de cobrança (Pix, boleto, cartão) | F23 — ajuda/16733399: "Pix, cartão de crédito ou boleto" | Não existe | Bloqueada externamente | — | — | `PaymentProvider` + Asaas aguarda conta (BLK-06) |

## Agenda

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Google Agenda nos dois sentidos | A1/A1b — /agenda: "Marcou aqui. Apareceu lá. E o contrário também." | OAuth, criação com confirmação, sync incremental | Testada | `tests/integrations/google.test.ts` | Conflito de horário avisado antes de gravar | Credenciais reais (BLK-07); push `events.watch` não feito |
| Reuniões do Meet com ata | A2/A2b/A2c — /como-usar: "Sofi, entra nessa reunião: meet.google.com/…" | Ata/transcrição colada pelo titular vira decisões e tarefas (prévia, escolha, sem duplicar) em `/app/tarefas/reuniao` | Testada | `tests/unit/meeting-minutes.test.ts`, `tests/db/meeting-tasks.test.ts` | Nunca entra em reunião nem grava ninguém; nada é criado sem confirmação | Resumo livre e áudio dependem do Gemini (BLK-04); não integra com o Meet |
| Agenda pública de agendamento | A3 — /agenda: "A pessoa escolhe entre os horários livres e marca com você" | `/agendar/[endereço]`: só horários livres, reserva concorrente não duplica, cancelamento por link | Testada | `tests/unit/booking-slots.test.ts`, `tests/db/booking.test.ts`, E2E | Não expõe detalhes da agenda; flag liga/desliga no Super Admin | — |
| Recados a contatos pelo WhatsApp | A4 — /agenda: "A Sofi cuida da mensagem pelo WhatsApp" | Não existe por política | Pendente | — | Não envia a terceiros sem opt-in | Template aprovado + opt-in (BLK-10) |
| Link do Meet e convites | A5 — /agenda: "deixe o link do Meet junto do compromisso" | Convidados com confirmação | Implementada | `tests/ai/assistant.test.ts` | — | Não gera `conferenceData` do Meet |
| Remarcar e avisar | A6 — /agenda: "peça para remarcar e avisar os participantes" | Remarcar/cancelar com confirmação | Implementada | — | — | Hoje `sendUpdates=none`: o Google não avisa convidados |
| Resumo diário configurável | A7 — /agenda: "Receba um resumo no horário que combina com sua rotina." | Briefing com dados reais + automação com horário | Testada | `tests/integrations/automations.test.ts` | Mostra "sem dados" em vez de inventar | Ajuste de horário pela conversa |
| Lembretes recorrentes | A8 — /agenda: "Uma vez, toda semana ou todo mês." | Diário/semanal/mensal, disparo único, horário de verão | Testada | `tests/integrations/automations.test.ts`, `tests/unit/time-money.test.ts` | — | — |

## Tarefas, documentos e casa

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Tarefas com prazo e prioridade | T1 — home: "A Luna organiza tarefas, prazos e prioridades." | Kanban, Hoje/7 dias/Atrasadas, checklist, dependências, comentários | Testada | `tests/db/task-workflow.test.ts` | Regras no banco (checklist e dependência bloqueiam conclusão) | — |
| Projetos com checklist | T2 — /tarefas: "A pendência ganha prazo. O projeto ganha caminho." | Projetos com status e prazo | Implementada | — | — | Progresso por projeto não calculado |
| Listas de compras compartilhadas | T3 — /tarefas: "A lista do mercado, as tarefas da casa…" | `/app/compras`, família por padrão, "2 kg arroz, leite x2", quem marcou | Testada | `tests/db/shopping.test.ts` | Item igual pendente soma, não duplica | — |
| Drive com pastas e busca pelo assunto | T4 — /tarefas: "Documentos, fotos, PDFs e planilhas ficam no Meu Drive" | Pastas, título, tipos e busca full-text sem acento em nome/título/conteúdo indexado | Testada | `tests/db/document-library.test.ts` | Termo literal, sob RLS | Conteúdo de PDF ainda não é extraído para o índice; semântica aguarda BLK-04 |
| Documentos privados | T4 — /tarefas: "Documentos, fotos, PDFs e planilhas ficam no Meu Drive" | Upload, URL assinada, Storage com políticas | Testada | `tests/db/rls.test.ts` | Idempotency-Key no upload | Storage real (BLK-01) |
| Documento com lembrete de renovação | T6 — /tarefas: "Guarde o documento e combine quando quer ser avisado." | Vencimento com aviso antecipado e de vencido, uma vez por janela, só ao dono | Testada | `tests/db/document-library.test.ts` | Gatilho também nas regras personalizadas | — |
| Link público de pasta revogável | T7 — /tarefas: "Você também pode desativar esse link" | Não existe | Pendente | — | — | P2 |
| Relatórios de tarefas PDF/Excel | T8 — ajuda/16141104: "5 modelos de organização (...) em PDF ou Excel" | Não existe | Pendente | — | — | Reaproveitar gerador do FIN-13 |
| Despesas divididas na família | O4 — home: "sem limite de participantes e sem cobrança por pessoa" | `/app/familia`: igual, por valor ou percentual, quem deve a quem, acertos confirmados | Testada | `tests/unit/expense-split.test.ts`, `tests/db/shared-expenses.test.ts` | Permissão própria sem acesso ao financeiro pessoal | — |
| Hábitos | — (não observado no concorrente) | `/app/habitos` com sequência e recorde | Testada | `tests/unit/habits.test.ts`, `tests/db/habits.test.ts` | Diferencial | — |

## Empresa e fiscal

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| CRM (clientes, pipeline, propostas) | — (o concorrente não mostra CRM) | `/app/crm`: leads/clientes, pipeline configurável, propostas numeradas com total recalculado no banco; ferramentas de IA de pipeline e cadastro | Testada | `tests/db/crm.test.ts`, `tests/unit/proposal.test.ts`, `tests/ai/business-tools.test.ts` | Diferencial | PDF/envio da proposta não existe |
| Contas a pagar/receber e DRE | — | `/app/empresa/financeiro`: títulos, baixa parcial, estorno, centros de custo, DRE por competência e caixa | Testada | `tests/db/business-finance.test.ts`, `tests/unit/dre.test.ts` | Separado do financeiro pessoal dos membros | Gerencial; não substitui contabilidade |
| Emissão de NFS-e | N1 — ajuda/16733392: "emite notas fiscais de serviço eletrônicas (NFS-e) direto do painel" | Rascunho validado (CPF/CNPJ, código de serviço, ISS em centavos) pela conversa (ferramenta `nfse_draft`); sem tela própria; emissão recusada pelo provedor padrão | Testada | `tests/unit/nfse-draft.test.ts` | Nunca declara nota autorizada sem número e protocolo do provedor | Provedor fiscal + certificado A1 (BLK-08) |
| Perfil fiscal, PDF/XML, envio, rejeição | N2 — /notas-fiscais: "Envie os dados da empresa, o cartão CNPJ ou o contrato social." · N3 — /notas-fiscais: "disponível em PDF e XML" · N4/N4b — /operacao: "Manda a nota de R$ 1.280 do Rafael para a Ana do financeiro." · N5/N6/N7 — /notas-fiscais: "Se houver uma rejeição, explica o motivo" | Não existe | Pendente | — | — | Depende do FIS-01/BLK-08 |

## Pesquisa

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Pesquisa com fontes, preços, passagens, hotéis | P1/P1b — /pesquisas: "volta com um resumo e as fontes para você decidir" · P2 — /pesquisas: "Ítalo, pesquisa o preço médio desse notebook." · P3 — /pesquisas: "Compare opções de voo, pesquise uma hospedagem" · P4 — /como-usar: "hotel em Gramado pro feriado, até 600 a diária, casal" | Não existe; agente de pesquisa marcado "planejado" e não assume pedidos | Pendente | `tests/ai/approvals-agents.test.ts` (não roteia) | Não finge pesquisar | Grounding/busca (BLK-04/BLK-13) |
| Acesso a portais com login guardado | P5/P5b — /como-usar: "entra no portal do plano de saúde com meu login" | Não existe por decisão de segurança | Pendente | — | Não guarda senha de terceiros | — |
| Histórico de pesquisas | P6 — /pesquisas: "ficam na mesa de Pesquisas do painel e do app" | Não existe | Pendente | — | — | — |

## Operações e IA

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Pedidos compostos com vários assessores | O1 — /operacao: "O Theo entende os assuntos e reúne os assessores" | 13 agentes com roteamento determinístico, planos multi-etapa com dependência e rastreio | Testada | `tests/ai/plans-routing.test.ts`, `tests/ai/approvals-agents.test.ts` | Passo dependente de falha não executa | — |
| Pendências e próximos passos | O2 — /operacao: "organiza as pendências e mostra o próximo passo" | Central de Aprovações (risco 1–4, hash dos argumentos, expiração; risco 4 bloqueado no banco) | Testada | `tests/ai/approvals-agents.test.ts` | IA nunca paga/transfere | Tela sem E2E autenticado (BLK-01) |
| Avisos automáticos | O3 — home: "Seu resumo financeiro chega sem você precisar pedir." | 5 modelos + regras personalizadas (saldo baixo, gasto acima da média, cartão perto do limite, meta, documento, tarefa), insights com fórmula, outbox, horário de silêncio, push | Testada | `tests/integrations/automations.test.ts`, `tests/db/automation-rules-v2.test.ts`, `tests/db/insights.test.ts` | Simulação antes de ativar; anti-loop | VAPID real; regras personalizadas só notificam/criam tarefa/lembrete (sem WhatsApp) |
| Participantes sem cobrança por pessoa | O4 — home: "sem limite de participantes e sem cobrança por pessoa" | Workspaces família/empresa/profissional; limite de membros vem do plano editável no Super Admin | Testada | `tests/db/rls.test.ts`, `tests/db/saas-plans.test.ts` | — | Política comercial é decisão do titular do negócio |
| Convites | O4 — home: "sem limite de participantes e sem cobrança por pessoa" | Token de uso único, 7 dias, preso ao e-mail | Testada | `tests/db/roles-invitations.test.ts` | — | — |
| Permissões por participante | O5 — /operacao: "acompanha a permissão que você definiu" | 8 papéis × módulo × ação + permissões individuais na tela Membros | Testada | `tests/db/roles-invitations.test.ts`, `tests/db/shared-expenses.test.ts` | Privilégio mínimo; sem autoedição | — |
| Histórico de atividades | O6 — /operacao: "Consulte os avisos e o histórico de atividades." | `audit_logs` e execuções de IA; tela só no Super Admin | Implementada | — | — | Linha do tempo para o usuário não existe |
| Memória do assistente | — | `/app/memoria`: ver, ensinar, corrigir, fixar, exportar e apagar | Testada | `tests/db/memories.test.ts` | Diferencial; recusa senha/cartão/CPF | Busca vetorial (BLK-04) |
| Busca global | — | Ctrl+K em 11 fontes + telas, sob RLS | Testada | `tests/db/global-search.test.ts` | Diferencial | — |
| Recibo por ação | O8 — Google Play: "Toda ação vem com recibo" | Confirmação, idempotência e registro por execução | Testada | `tests/ai/assistant.test.ts` | — | — |
| Conector MCP somente leitura | O9 — ajuda/17827887: "O acesso é somente leitura" | Não existe | Pendente | — | — | P2 |
| Suporte humano | O10 — home: "suporte humano ajuda com plano, cobrança e acesso" | Chamados + acesso do suporte só com autorização do titular | Implementada | — | Acesso auditado e com prazo | Teste do fluxo de chamado |

## Canais

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| WhatsApp como canal principal | C1 — home: "Você só manda uma mensagem no WhatsApp." | **Número único** para todos os assinantes (Meta Cloud, Whaileys ou Evolution no mesmo contrato); vínculo em 1 clique (`APP-XXXX-XXXX` pronto na mensagem); menu de 15 opções com fallback em texto; orientação a número desconhecido (1×/24 h, sem dado) | Testada | `tests/integrations/whatsapp*.test.ts` (inclui `whatsapp-multitenant.test.ts`: 3 clientes simultâneos, isolamento de despesas, respostas e memória), `whaileys.test.ts`, `tests/unit/whatsapp-menu.test.ts` | Saldos ocultos no WhatsApp por padrão; operação sensível exige aprovação autenticada no app (link de uso único, 15 min) | Instância e número reais (BLK-03) |
| Conta comercial verificada pela Meta | C1b — /seguranca: "conta comercial verificada pela Meta" | Adaptador Cloud API | Bloqueada externamente | `tests/integrations/whatsapp.test.ts` | — | Verificação Business (BLK-10) |
| Cada participante no próprio WhatsApp | C1c — /financas: "Cada uma conversa pelo próprio WhatsApp" | Número verificado por usuário | Testada | `tests/integrations/whatsapp-linking.test.ts` | — | — |
| Painel web | C2/C2b — home: "O painel abre no navegador" | Todas as telas `/app/*`, tema claro/escuro/sistema | Testada | `tests/e2e/public.spec.ts` (páginas públicas) | Demo pública sem banco nem IA | E2E autenticado depende do BLK-01 |
| App móvel | C3/C4 — Google Play: "este app é o seu painel completo" | PWA instalável com barra mobile; wrapper Capacitor configurado (`docs/MOBILE_APPS.md`) | Testada | `tests/e2e/public.spec.ts` (Pixel 7), `tests/unit/mobile-config.test.ts` | — | Builds e lojas: BLK-12 |

## Planos e preços

| Funcionalidade | Evidência | App Assessor | Status | Teste | Diferencial | Limitação |
|---|---|---|---|---|---|---|
| Plano anual/mensal | Home/FAQ | Planos, preços, cupons e add-ons editáveis no Super Admin; nenhum preço fixo no código | Testada | `tests/db/saas-plans.test.ts`, `tests/unit/marketing-claims.test.ts` | Custo e margem por cliente (SAAS-03) | Checkout real (BLK-06) |
| Garantia de 7 dias | Home | Período de teste configurável por plano (`trial_days`) | Testada | `tests/db/saas-plans.test.ts` | — | Política de reembolso: jurídico (BLK-11) |
| Uso justo | Termos 26.1 | Limites por plano + add-ons; recursos essenciais nunca bloqueados | Testada | `tests/db/saas-plans.test.ts` | — | — |

## Segurança operacional (diferencial, sem equivalente público no concorrente)

| Funcionalidade | App Assessor | Status | Teste |
|---|---|---|---|
| Aprovação em níveis 1–4 | Consultas e rotina direto; sensível (nível 3) só com aprovação autenticada no app via link de uso único; pagamentos/transferências (nível 4) bloqueados | Testada | `tests/db/approval-links.test.ts` (expirado, reutilizado, usuário errado, "sim" no canal, conteúdo imutável) |
| Central do WhatsApp no Super Admin | Status, QR administrativo, clientes vinculados mascarados, filas e dead letter, revogação auditada, sem leitura de conversas | Testada | `tests/db/whatsapp-central.test.ts` |
| Central de Integrações | Teste de conexão somente leitura por provedor, sem exibir segredos | Testada | `tests/unit/integration-checks.test.ts` |

## Lacunas abertas (fila, ordem de prioridade)

Itens sem dependência externa que entram na fila de execução (`TASK_QUEUE.json`):
1. **XLSX pelo WhatsApp** (hoje CSV/OFX).
2. **Avisar participantes ao remarcar** (A6): opção explícita de `sendUpdates=all`, com confirmação.
3. **Linha do tempo de atividades do usuário** (O6).
4. **Categorias próprias pela IA** (F8) e **gráficos salvos** (F10).

Dependentes de terceiros: Open Finance real (BLK-05), WhatsApp real (BLK-03/BLK-10), NFS-e (BLK-08), cobrança (BLK-06), pesquisa (BLK-04/BLK-13), lojas (BLK-12).
