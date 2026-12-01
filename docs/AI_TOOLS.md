# Ferramentas de IA

Definidas em `src/server/ai/tools.ts`. O Gemini recebe as declarações (JSON Schema gerado do Zod) e
devolve chamadas; o executor (`executor.ts`) valida, autoriza (RLS do ator), registra e executa.

## Estados

`proposed → awaiting_confirmation → running → succeeded | failed | cancelled`

Cada chamada tem registro próprio em `ai_tool_executions` (idempotente por `provider:mensagem:índice`).
Falha de uma ação não desfaz as demais; a resposta lista o status de cada item.

## Risco (Central de Aprovações)

| Nível | Tipo | Regra |
|---|---|---|
| 1 | Consulta | Executa direto |
| 2 | Operação reversível | Executa; confirma quando os argumentos exigirem (ex.: valor ≥ R$ 5.000, parcelado) |
| 3 | Ação externa/sensível | **Sempre** pede aprovação |
| 4 | Operação financeira crítica | **Nunca** executa (bloqueado no executor e por constraint no banco) |

A aprovação guarda `args_hash` (SHA-256 dos argumentos com chaves ordenadas), resumo e `expires_at` (30 min).
Argumentos de uma ação pendente são imutáveis (trigger). Antes de executar, o servidor revalida hash, expiração e risco.

## Agentes

13 agentes em `src/server/ai/agents.ts`. Roteamento determinístico por palavras-chave: um único especialista casado assume;
nenhum ou vários ⇒ orquestrador. O especialista só recebe (e só pode executar) as ferramentas do seu domínio.
Agentes com status `planned` não assumem pedidos até terem ferramentas reais.

## Aprovação por nível (V5)

- **1 (consulta)** e **2 (rotina):** executam direto, dentro das permissões e da privacidade do canal. Rotina com valor alto confirma no próprio canal ("1"/"sim").
- **3 (sensível):** no painel, confirmação normal. Pelo WhatsApp, `requires_app_approval`: link `/app/aprovar/<token>` de uso único (15 min), exige login do mesmo titular; "sim" no canal não executa (serviço + trigger `guard_app_approval`).
- **4 (crítica):** pagamentos, transferências, investimentos, crédito — nunca executa (constraint `ai_tool_executions_risk4_never_runs`).

## Catálogo

| Ferramenta | Confirmação | Observações |
|---|---|---|
| `get_day_briefing` | não | Somente dados reais; lacunas explícitas |
| `list_calendar_events` | não | |
| `check_availability` | não | |
| `create_calendar_event` | se `sync_google`, convidados ou `allow_conflict` | Conflito ⇒ volta para `awaiting_confirmation` com `allow_conflict: true` |
| `update_calendar_event` / `cancel_calendar_event` | sim | |
| `create_contact` | sim | E.164, dedupe por telefone/e-mail, Google opcional |
| `find_contact` | não | |
| `create_expense` / `create_income` | se algum item ≥ R$ 5.000 | Vários itens em uma chamada |
| `create_category` / `rename_category` | não (risco 2) | Só categorias próprias; nome igual a uma padrão reaproveita; padrão não é renomeada |
| `delete_category` | sim (risco 3) | Lançamentos vão para "Outros"; pelo WhatsApp exige aprovação no app |
| `list_transactions`, `create_task`, `complete_task`, `create_reminder`, `list_reminders`, `search_documents`, `generate_report` | não | |
| `list_business_integrations` | não | Apenas lista status; nenhuma ação externa |
| `request_confirmation` | — | Pergunta ao usuário sem executar |
| `bank_balances` | não | Open Finance somente leitura; informa a data do saldo. Oculto no WhatsApp sem permissão do titular |
| `list_credit_cards`, `simulate_purchase`, `cashflow_forecast`, `financial_health` | não | Calculados pelo motor determinístico; ocultos no WhatsApp sem permissão |
| `create_card_purchase` | sim | Parcelas em centavos, idempotente |
| `create_goal`, `list_goals` | criar: sim | |
| `create_automation` | sim | Respeita o limite do plano |
| `net_worth` | não | Patrimônio líquido (agente Patrimônio); oculto no WhatsApp sem permissão |
| `register_asset` | sim | Valor informado pelo usuário; não é avaliação de mercado |
| `log_habit` | não | Risco 1; marca o dia de hoje (idempotente) e responde com a sequência calculada |
| `add_shopping_items` | não | Risco 1; cria a lista se não existir; item pendente igual não duplica (soma quantidade) |
| `add_checklist_item` | não | Item no checklist de uma tarefa; concluir exige checklist completo e dependência concluída |
| `transfer_between_accounts` | se ≥ R$ 5.000 | Risco 2; **registra** transferência já feita entre contas próprias cadastradas (não movimenta banco); neutra no resultado; idempotente |
| `nfse_draft` | não | Risco 1 (agente Fisco); valida rascunho e calcula ISS em `src/server/fiscal/nfse.ts`; **nunca emite** |
| `crm_pipeline_summary`, `crm_find_account`, `biz_list_overdue`, `biz_dre` | não | Risco 1 (agente Negócio), só em workspace empresa/profissional e com permissão `crm.read`/`finance.read`; valores e DRE calculados pelo sistema |
| `crm_create_lead` | não | Risco 2; cria lead e, opcionalmente, oportunidade com valor |
| `biz_create_title` | se ≥ R$ 5.000 | Risco 2; conta a pagar/receber, idempotente. Baixa, cancelamento e envio de proposta só pelo painel |
| `request_payment_or_transfer` | nunca executa | Risco 4: a IA não move dinheiro; orienta o usuário a fazer no banco |

Confirmações expiram em 30 minutos. No WhatsApp: responder `1`/`sim` ou `2`/`cancelar`.

## Modelo e custos

- `GEMINI_MODEL` (padrão `gemini-flash-latest`), temperatura 0.2, timeout 25 s, máx. 10 chamadas por mensagem.
- Áudio e imagem enviados como `inlineData` (até 8 MB). Sem escuta contínua: só processa o que o usuário envia.
- Custo estimado = tokens × `GEMINI_PRICE_*_PER_MTOK` (ajuste conforme a tabela vigente do Google).
- Sem Gemini configurado: resposta explícita "Não configurado", nenhuma ação.
