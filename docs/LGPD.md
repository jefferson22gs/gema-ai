# LGPD — tratamento de dados pessoais

> **Documento técnico de apoio, a revisar por jurídico (BLK-11).** Descreve o que o código faz hoje. Bases legais,
> prazos de retenção e papéis (controlador/operador) abaixo são **propostas** da equipe técnica e não constituem
> parecer jurídico. As páginas `src/app/(site)/privacidade/page.tsx` e `src/app/(site)/termos/page.tsx` são minutas.
> O encarregado (DPO) ainda não foi definido; o contato é configurado por `NEXT_PUBLIC_DPO_EMAIL`.

Papéis propostos (a revisar por jurídico):

- **Código Base / GEMA AI** — controladora dos dados de conta, cobrança, segurança e uso da plataforma; operadora dos
  dados que um cliente empresarial insere sobre terceiros (CRM, contas a pagar/receber).
- **Titular do workspace** — controlador dos dados de terceiros que cadastra (contatos, clientes do CRM, convidados da agenda).

## 1. Dados pessoais por tabela

Fonte: `supabase/migrations/*.sql` (inclusive as não commitadas `20261130000101_crm.sql`,
`20261130000102_business_finance.sql`, `20261130000301_document_folders_expiry.sql` e `20261130000302_trips.sql`).
Modelo completo em [`ERD.md`](ERD.md).

### 1.1 Identidade, conta e segurança

| Tabela | Dados pessoais | Titular | Base legal proposta (a revisar por jurídico) |
|---|---|---|---|
| `auth.users` (Supabase Auth) | e-mail, hash de senha, metadados de login, provedor OAuth | usuário | Execução de contrato (art. 7º, V) |
| `profiles` | nome, e-mail, telefone E.164, fuso, idioma | usuário | Execução de contrato |
| `user_preferences` | horários de silêncio, canais, memória ativada | usuário | Execução de contrato |
| `consent_records` | tipo, versão, origem e data de cada consentimento | usuário | Cumprimento de obrigação legal / prova de consentimento (art. 7º, II; art. 8º, §2º) |
| `workspace_members`, `workspace_invitations` | vínculo usuário–workspace, papel; **e-mail de convidado** (ainda não usuário) | usuário / convidado | Execução de contrato; legítimo interesse do titular que convida |
| `audit_logs` | `actor_id`, ação, metadados, `ip` (coluna existe; o código atual não a preenche) | usuário | Legítimo interesse (segurança) / obrigação legal (art. 37) |
| `support_cases`, `support_access_grants` | texto do chamado, operador de suporte, justificativa | usuário / operador | Execução de contrato; legítimo interesse |
| `platform_admins` | vínculo de operador interno | operador | Legítimo interesse |
| `rate_limits` | chave de bucket com ID de usuário, conta ou **IP** (`cf-connecting-ip`, `src/server/http.ts`) | usuário / visitante | Legítimo interesse (prevenção a fraude e abuso) |
| `idempotency_keys` | ID do usuário, hash da requisição, resposta gravada (24 h) | usuário | Legítimo interesse (integridade) |

### 1.2 Finanças (dados financeiros — sigilo bancário; tratar como alto risco)

| Tabela | Dados pessoais | Base legal proposta (a revisar por jurídico) |
|---|---|---|
| `transactions`, `financial_accounts`, `categories`, `budgets`, `recurring_transactions` | lançamentos, descrições, estabelecimento (`merchant`), valores | Execução de contrato |
| `credit_cards`, `credit_card_bills` | apelido, bandeira, **4 últimos dígitos** (o número completo nunca é armazenado — comentário da coluna `credit_cards.last4`) | Execução de contrato |
| `goals`, `goal_contributions`, `debts`, `assets`, `net_worth_snapshots`, `recurring_candidates`, `categorization_rules` | metas, dívidas (credor, taxa), patrimônio | Execução de contrato |
| `bank_connections`, `bank_accounts`, `balance_snapshots`, `bank_sync_logs`, `bank_sync_cursors` | instituição, número **mascarado** (`•••• 1234`, `src/server/open-finance/pluggy.ts`), saldos, limite | **Consentimento** do titular no fluxo Open Finance do provedor (Res. Conjunta nº 1/2020) + execução de contrato |
| `shared_expenses`, `shared_expense_shares`, `settlements` | quem pagou, quem deve, valores entre membros | Execução de contrato |
| `crm_accounts` (não commitado) | **dados de terceiros**: nome, e-mail, telefone, **CPF/CNPJ** (`tax_id`), observações | Legítimo interesse / execução de contrato do cliente empresarial (GEMA como operador) |
| `crm_opportunities`, `crm_proposals`, `crm_proposal_items` (não commitado) | negociações e propostas vinculadas a terceiros | idem |
| `biz_titles`, `biz_title_payments` (não commitado) | nome do fornecedor/cliente (`counterparty_name`), valores | idem |

### 1.3 Agenda, tarefas, documentos e viagens

| Tabela | Dados pessoais | Base legal proposta (a revisar por jurídico) |
|---|---|---|
| `contacts` | **dados de terceiros**: nome, telefone, e-mail, empresa, notas, ID do Google People | Legítimo interesse do titular (uso doméstico/profissional) |
| `calendar_events`, `calendar_sync_state` | títulos, local, participantes (`attendees`), IDs externos do Google | Execução de contrato |
| `booking_pages`, `bookings` | **visitante anônimo**: nome, e-mail, observação; hash do token de cancelamento | Execução de procedimentos preliminares a pedido do visitante (art. 7º, V) |
| `tasks`, `task_comments`, `task_lists`, `projects`, `reminders`, `habits`, `habit_logs`, `shopping_lists`, `shopping_items` | conteúdo livre, responsáveis, rotina e hábitos | Execução de contrato |
| `documents`, `document_extractions`, `document_folders` (pastas não commitadas) + bucket `documents` | arquivos enviados (podem conter **documentos de identidade, CNH, passaporte, saúde** — tipos `id`, `driver_license`, `passport`, `health` em `20261130000301`), dados extraídos por IA, texto extraído | Execução de contrato; **dado sensível de saúde exige consentimento específico (art. 11, I) — a revisar por jurídico** |
| `trips` e filhas (não commitado) | destino, datas, roteiro, participantes, vínculo com lançamentos e documentos | Execução de contrato |

### 1.4 Canais, IA e notificações

| Tabela | Dados pessoais | Base legal proposta (a revisar por jurídico) |
|---|---|---|
| `channel_accounts`, `channel_link_codes`, `channel_link_attempts` | número de WhatsApp (`address`), códigos (só hash), tentativas por número | Consentimento (opt-in registrado em `consent_records` como `whatsapp_optin`) |
| `conversations`, `messages`, `conversation_notes` | conteúdo das conversas com o assistente (texto, transcrições de áudio, descrições de imagem), modo humano/IA | Execução de contrato |
| `ai_memories` | fatos sobre o titular (preferências, rotina, pessoas, saúde — categoria `health`) | **Consentimento** (`user_preferences.memory_enabled`, opt-in) |
| `gmail_bill_suggestions` | do e-mail do titular só o mínimo para sugerir conta: id da mensagem, assunto (≤120), remetente, data, linha digitável, valor e vencimento — **nunca o corpo** | **Consentimento** (o titular conecta o Gmail com escopo `gmail.readonly` e aciona a varredura; pode desconectar) |
| `ai_tool_executions`, `execution_plans`, `execution_plan_steps` | argumentos das ações pedidas à IA, texto do pedido | Execução de contrato |
| `ai_usage` | contagem de tokens e custo por usuário | Legítimo interesse (controle de custos) |
| `integrations`, `encrypted_oauth_tokens`, `oauth_states` | conta externa conectada, tokens OAuth **cifrados** (AES-256-GCM, `OAUTH_ENCRYPTION_KEY`) | Consentimento na tela de autorização do Google |
| `notification_outbox`, `notification_deliveries`, `email_messages`, `push_subscriptions` | conteúdo das notificações, e-mail de destino, endpoint de push e `user_agent` | Execução de contrato; push e e-mail de marketing por consentimento |
| `provider_webhook_events` | payload bruto de webhooks **válidos** (pode conter número e texto de WhatsApp); inválidos são gravados sem payload (`src/server/webhooks/log.ts`) | Legítimo interesse (auditoria de integração) |
| `billing_events`, `subscriptions` | eventos do provedor de cobrança por workspace | Execução de contrato / obrigação legal fiscal |

## 2. Consentimentos (`consent_records`)

Tipos aceitos pela tabela (`20261119000002_identity_tenancy.sql`): `terms`, `privacy`, `marketing_email`,
`whatsapp_optin`, `ai_memory`, `push`. Leitura e inserção só pelo próprio titular (RLS em `20261119000005_rls.sql`).

Onde o código grava hoje:

| Tipo | Onde | Versão / origem |
|---|---|---|
| `terms`, `privacy` | cadastro — `src/app/(auth)/actions.ts` (linha ~68) | `2026-11` / `signup` |
| `whatsapp_optin` | vinculação do número — `src/server/messaging/verification.ts` (linhas ~127 e ~175) | `2026-11` / `whatsapp_inbound_code` ou `whatsapp_verification` |

| `ai_memory` | ligar/desligar memória em Configurações — `updateProfileAction` → `recordConsentChange` (`src/server/services/consent.ts`), só quando muda | `CONSENT_VERSION.ai_memory` / `web` |
| `push` | inscrição do aparelho (concede) e remoção do último aparelho (revoga) — `src/app/api/push/subscription/route.ts` | `CONSENT_VERSION.push` / `web` |

Teste: `tests/db/lgpd.test.ts` ("concessão e revogação registradas só quando mudam, com versão").

Lacunas restantes:

- `marketing_email` **nunca é gravado** (não há envio de marketing hoje). Histórico anterior: `ai_memory` e `push` também não eram. A memória do assistente e os canais (e-mail,
  WhatsApp, push) são ligados/desligados em `src/app/app/actions.ts` (`updateProfileAction`, que grava
  `user_preferences.memory_enabled` e `channels`) sem registrar evidência versionada em `consent_records`.
- **Revogação** não é registrada: desvincular o WhatsApp (`src/server/messaging/verification.ts`, `revoked_reason`)
  revoga o canal mas não insere `granted = false`; desligar a memória também não.
- As versões `2026-11` estão fixas no código; não há tabela de versões de termos/política nem novo aceite quando a minuta mudar.

## 3. Direitos do titular (art. 18) implementados

| Direito | Implementação | Teste |
|---|---|---|
| Confirmação e acesso | Telas do app (`/app/*`); `GET /api/account/export` | — |
| Portabilidade | `src/app/api/account/export/route.ts` + `src/server/services/account-export.ts`: todas as tabelas públicas com `owner_id`/`user_id` do titular, descobertas pelo catálogo (exclusões justificadas em `EXPORT_EXCLUDED`), sem colunas de segredo; links de 1 h para baixar cada arquivo; rate limit 3/h; auditado (`account.exported`) | `tests/db/lgpd.test.ts` |
| Portabilidade da memória | `src/app/api/memory/export/route.ts` → `exportMemories` (`src/server/services/memories.ts`), por workspace; auditado (`memory.exported`) | `tests/db/memories.test.ts` ("cria, não duplica, edita, fixa, exporta e exclui") |
| Correção | edição de perfil (`updateProfileAction`) e de cada registro nas telas | — |
| Eliminação (conta) | `deleteAccountAction` em `src/app/app/configuracoes/account-actions.ts`: exige digitar `EXCLUIR`; audita `account.deleted`; apaga workspaces dos quais é o único owner; remove arquivos do bucket `documents` cujo `owner_id` é o titular; exclui o usuário do Auth (cascade) | `tests/db/account-deletion.test.ts` (tarefas, lançamentos, mensagens e perfil somem; workspace família de outro owner permanece) |
| Eliminação (memória) | excluir item ou "esquecer tudo" em `/app/memoria` (`src/server/services/memories.ts`) | `tests/db/memories.test.ts` |
| Revogação de consentimento | desligar memória/canais em Configurações; desvincular WhatsApp; desconectar Google (remove `encrypted_oauth_tokens`, `src/server/integrations/google/oauth.ts`); revogar Open Finance (`bank_connections.revoked_at`) | `tests/integrations/google.test.ts`, `tests/integrations/whatsapp-linking.test.ts` |
| Informação sobre compartilhamento | texto em `src/app/(site)/privacidade/page.tsx` (minuta) e seção 5 deste documento | — |
| Revisão de decisão automatizada (art. 20) | a IA não toma decisão com efeito jurídico: ações de risco ≥ 3 exigem aprovação humana e risco 4 nunca executa (`src/server/ai/tools.ts`; check `ai_tool_executions_risk4_never_runs` em `20261126000002_approvals.sql`) | `tests/ai/approvals-agents.test.ts` |

## 4. Retenção

O que existe **no código**:

| Dado | Regra | Onde |
|---|---|---|
| `idempotency_keys` | expira em 24 h; removidas a cada execução do cron | `purgeExpiredIdempotencyKeys` (`src/server/idempotency.ts`) chamado por `src/app/api/automations/dispatch/route.ts` |
| `oauth_states` | 10 min, uso único (apagado ao consumir no callback) | `src/server/integrations/google/oauth.ts` |
| `channel_link_codes` | expiram (`expires_at`); usados/cancelados marcados | `src/server/messaging/verification.ts` |
| `support_access_grants` | acesso de suporte sempre com `expires_at` | `20261127000004_live_inbox.sql` |
| Exclusão de conta | remoção imediata por cascade a partir de `auth.users` | `account-actions.ts` |
| Expurgo diário (SEC-02) | conversas além de `ai_retention_days`; `rate_limits` > 2 dias; `channel_link_attempts` > 30 dias; payload de webhooks processados > 30 dias; soft-deletes > 30 dias (documentos com `retention_until` futuro preservados). **Desligado** até a flag `lgpd.retention_purge` ser ligada no Super Admin | `purgeByRetention` (`src/server/services/consent.ts`), cron 01h UTC; `tests/db/lgpd.test.ts` |
| Histórico no contexto da IA | só as 8 mensagens mais recentes e só com memória ativada | `src/server/ai/orchestrator.ts` (linhas ~213–219) |

Sem rotina de expurgo (manter até decisão jurídica): `audit_logs`, `notification_outbox`, `email_messages`, `ai_usage` (só métricas), `system_jobs`. `documents.retention_until` é respeitado, mas nenhuma tela o preenche.

Prazos implementados acima são **propostas** e só valem com a flag ligada. Prazos para decisão do jurídico: conversas = `ai_retention_days`; webhooks e rate
limits = 30 dias; tentativas de vinculação = 90 dias; auditoria = 5 anos; dados fiscais/cobrança = prazo legal.

## 5. Operadores e suboperadores

Somente integrações com adaptador no código. Variáveis em `.env.example`. Todas **a revisar por jurídico** quanto a
contrato (DPA), localização e transferência internacional (art. 33).

| Fornecedor | Função | Dados enviados | Adaptador | Transferência internacional |
|---|---|---|---|---|
| Supabase | Postgres, Auth, Storage | todos os dados da plataforma | `src/lib/db`, `src/lib/supabase/*` | depende da região do projeto (BLK-01) |
| Vercel | hospedagem, funções, cron | requisições, logs de aplicação | deploy (BLK-02) | sim (a confirmar) |
| Cloudflare | DNS/WAF/proxy | IP e cabeçalhos de requisição | `docs/DNS_CLOUDFLARE.md` | sim (a confirmar) |
| Google — Gemini API | modelo de IA (chat, extração de documentos, áudio/imagem) | texto das mensagens, até 8 mensagens de histórico (com memória ativada), memórias, arquivos enviados para extração (base64) | `src/server/ai/model.ts`, `src/server/ai/extraction.ts` | sim; verificar termos de uso de dados do plano contratado (BLK-04) |
| Google — OAuth/Calendar/People | sincronização de agenda e contatos | eventos, contatos | `src/server/integrations/google/*` | sim (BLK-07) |
| Resend | e-mail transacional (primário) | e-mail do destinatário, conteúdo | `src/server/email/providers.ts` | sim (BLK-09) |
| Brevo | e-mail (secundário/fallback) | idem | `src/server/email/providers.ts` | a confirmar (BLK-09) |
| Pluggy | Open Finance (somente leitura) | consentimento e dados bancários do titular | `src/server/open-finance/pluggy.ts` | a confirmar (BLK-05) |
| Belvo | Open Finance (futuro) | — (adaptador `BelvoNotImplementedProvider`, não envia dados) | `src/server/open-finance/belvo.ts` | — |
| Meta — WhatsApp Cloud API | canal WhatsApp oficial | número, mensagens | `src/server/messaging/meta.ts` | sim (BLK-10) |
| Evolution API | canal WhatsApp (host persistente próprio, VM Oracle) | número, mensagens, mídia | `src/server/messaging/evolution.ts` | depende da região da VM; a confirmar |
| Whaileys | canal WhatsApp com botões/listas (host próprio) | número, mensagens | `src/server/messaging/whaileys.ts` | idem |
| Serviços de Web Push (Google FCM, Mozilla, Apple, Microsoft WNS) | entrega de notificações push | endpoint, conteúdo cifrado da notificação | `src/server/notifications/push.ts`, `push-subscriptions.ts` | sim |
| Provedor de cobrança (`BILLING_PROVIDER`, Asaas previsto) | assinatura SaaS | workspace, eventos de pagamento | `src/server/billing/provider.ts` | a confirmar (BLK-06) |
| Sentry (`SENTRY_DSN`) | observabilidade | lido em `src/lib/env.ts`; **não há envio implementado** | — | — |

## 6. Segurança aplicada a dados pessoais (resumo)

Detalhes em [`RLS_AND_SECURITY.md`](RLS_AND_SECURITY.md) e [`THREAT_MODEL.md`](THREAT_MODEL.md): RLS em 100% das
tabelas (`tests/db/rls.test.ts`), conversas e memórias sempre privadas ao titular, tokens OAuth cifrados, códigos e
tokens só como hash, número de cartão nunca armazenado, mascaramento de PII no Super Admin (`maskPii` em
`src/lib/utils.ts`, usado em `src/server/admin/queries.ts`), acesso de suporte temporário e auditado, memória recusa
senha/cartão/CPF (`tests/db/memories.test.ts`). Resposta a incidentes: `docs/RUNBOOK.md` (comunicação à ANPD/titulares).

## 7. Lacunas e pendências

Técnicas (encontradas no código):

1. ~~**Exportação incompleta**~~ — corrigido em SEC-02 (exportação por catálogo + arquivos). Texto original: — `src/app/api/account/export/route.ts` não inclui: `ai_memories` (exportadas à parte,
   só do workspace atual), `habits`/`habit_logs`, `shopping_lists`/`shopping_items`, `shared_expenses`/`settlements`,
   `goals`/`goal_contributions`, `debts`, `assets`/`net_worth_snapshots`, `credit_cards`/`credit_card_bills`,
   `financial_accounts`, `budgets`, `recurring_transactions`, `bank_connections`/`bank_accounts`/`balance_snapshots`,
   `booking_pages`/`bookings`, `task_comments`, `conversation_notes`, `channel_accounts`, `integrations`,
   `automation_rules`, `notification_outbox`, `ai_tool_executions`, `execution_plans`, `document_extractions`,
   `document_folders`, `crm_*`, `biz_*`, `trips` e filhas, `support_cases`. Também não inclui o conteúdo dos arquivos do Storage.
2. ~~**Exportação sem teste**~~ — `tests/db/lgpd.test.ts`. Original: — nenhum teste cobre `GET /api/account/export`.
3. ~~**`/api/memory/export` sem rate limit**~~ — corrigido (10/h). Original: (`src/app/api/memory/export/route.ts`), ao contrário de `/api/account/export`.
4. ~~**Retenção não aplicada**~~ — rotina pronta, desligada até aprovação dos prazos (BLK-11). Original: — `workspaces.ai_retention_days` e `documents.retention_until` sem uso; sem expurgo de
   soft-deletes, webhooks, rate limits com IP e tentativas de vinculação (seção 4).
5. **Consentimentos incompletos** — `ai_memory` e `push` corrigidos; falta `marketing_email` e revogação ao desvincular WhatsApp. Original: — `ai_memory`, `push`, `marketing_email` e revogações não registrados (seção 2).
6. ~~**Exclusão de conta apaga dados de equipe/família**~~ — corrigido (`20261130000402`): autoria vira nula em CRM, `biz_*`, compras, comentários, notas e viagens. `shared_expenses.created_by/paid_by` mantidos em cascade (a despesa é do pagador). Original: — colunas de autoria com `on delete cascade` para `auth.users`
   (`crm_accounts.created_by`, `crm_opportunities.created_by`, `crm_proposals.created_by`, `biz_titles.created_by`,
   `biz_title_payments.created_by`, `shopping_items.added_by`, `task_comments.author_id`, `shared_expenses.created_by`,
   `trip_*`.`created_by`/`linked_by`): quando um colaborador exclui a conta, registros do workspace compartilhado somem.
   Avaliar `on delete set null` (migration aditiva) — decisão de produto/jurídico.
7. **Arquivos órfãos no Storage** — a exclusão remove arquivos com `owner_id` do titular, mas documentos de **outros**
   membros dentro de workspaces apagados por cascade (único owner) não têm seus objetos removidos do bucket.
8. **Dados sensíveis sem tratamento específico** — tipos de documento `health`, `id`, `passport`, `driver_license`
   (`20261130000301`, não commitado) e memória de categoria `health` não têm consentimento específico (art. 11).
9. **`audit_logs.ip`** existe mas não é preenchido; se passar a ser, definir retenção.
10. **Dados de terceiros** (contatos, CRM com CPF/CNPJ, convidados da agenda pública, convites por e-mail) sem fluxo
    para atender pedido do próprio terceiro (ex.: exclusão a pedido do convidado de `bookings`).

Jurídicas (BLK-11):

- Definir encarregado (DPO) e publicar contato; revisar minutas de privacidade e termos.
- Validar bases legais, papéis controlador/operador (especialmente CRM e financeiro empresarial) e cláusulas de operador.
- Aprovar prazos de retenção e política de backups (Supabase retém backups conforme o plano).
- Avaliar transferência internacional (Gemini, Vercel, Resend, Meta) e necessidade de cláusulas-padrão.
- Avaliar se Open Finance e documentos de saúde exigem RIPD (relatório de impacto, art. 38).
