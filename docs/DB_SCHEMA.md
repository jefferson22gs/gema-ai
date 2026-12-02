# Modelo de dados

Migrations em `supabase/migrations/` (ordem lexical):

| Arquivo | Conteúdo |
|---|---|
| `…01_foundation.sql` | schema `app`, `set_updated_at`, `role_rank` |
| `…02_identity_tenancy.sql` | profiles, plans, workspaces, workspace_members, invitations, subscriptions, billing_events, user_preferences, consent_records, platform_admins, audit_logs, feature_flags, support_cases; helpers `app.is_member/can_read/can_write`; trigger de novo usuário; `create_workspace()` |
| `…03_domain_core.sql` | contacts, calendar_events, calendar_sync_state, financial_accounts, categories, recurring_transactions, transactions, budgets, task_lists, projects, tasks, reminders |
| `…04_platform_ops.sql` | integrations, encrypted_oauth_tokens, oauth_states, channel_accounts, provider_webhook_events, conversations, messages, ai_tool_executions, ai_usage, automation_rules, automation_runs, notification_outbox, notification_deliveries, email_messages, push_subscriptions, documents, document_extractions, system_jobs, rate_limits + `rate_limit_hit()` |
| `…05_rls.sql` | RLS em todas as tabelas, políticas e `write_audit()` |
| `…06_storage_and_reference_data.sql` | bucket privado `documents` + políticas, planos, categorias globais, feature flags |
| `20261127000006_idempotency_keys.sql` | `idempotency_keys` (respostas por `Idempotency-Key`, só service role, 24 h) |
| `20261127000007_public_booking.sql` | `booking_pages`, `bookings`; funções públicas `booking_page_public`, `booking_busy_public` (só início/fim), `book_slot` (advisory lock + checagem de sobreposição com folga, idempotente por `client_key`, cria evento e notificação) e `cancel_booking` (token com hash) |
| `20261127000008_task_workflow.sql` | `tasks.stage` (todo/doing/done) sincronizado com `completed_at`; trigger que valida checklist, bloqueia conclusão com itens pendentes ou dependência aberta, impede ciclos e dependência privada vista por outros; `task_comments` (RLS: lê quem vê a tarefa, escreve quem pode editá-la; sem update/delete) |
| `20261129000001_shopping_lists.sql` | `shopping_lists` (privada ou do workspace), `shopping_items` (único por nome normalizado enquanto pendente; `checked_by` automático); acesso via `app.shopping_list_access` + permissão do módulo tarefas; `member_display_name()` (só o nome, só entre membros de um mesmo workspace) |
| `20261129000002_shared_expenses.sql` | `shared_expenses`, `shared_expense_shares`, `settlements`; leitura só por quem pagou/participa; `register_shared_expense()` (só quem pagou, membros válidos, soma exata, idempotente, notifica participantes); acerto: só o pagador cria e só quem recebe confirma (trigger notifica) |
| `20261129000003_habits.sql` | `habits` (diário ou semanal com meta 1–7) e `habit_logs` (um por dia; só o dono registra, sem data futura) |
| `20261129000004_member_permissions.sql` | módulos `shared_expenses`/`shopping` na matriz; Familiar sem `finance.write`; `set_member_permissions()` (validada, auditada, sem autoedição, gestão só pelo proprietário) e `member_effective_permissions()`; cliente não grava mais `workspace_members.permissions` diretamente |
| `20261130000001_ai_plans_routing.sql` | `ai_usage.agent/task_kind/plan_id`; `ai_model_routes` (só service role); `execution_plans` e `execution_plan_steps` (leitura só do titular; escrita só pelo servidor); `cancel_execution_plan()` |
| `20261130000002_provider_costs.sql` | `provider_cost_rates` (versões das taxas de custo; só service role) |
| `20261130000003_admin_flags_prompts.sql` | `feature_flags.updated_by/updated_at` + flags `ai.plans`, `ai.model_routing`, `public.booking`, `signup.open`; `agent_prompt_versions` (uma ativa por agente; só service role) |
| `20261130000004_ai_memories.sql` | `ai_memories` (só o titular, por workspace; índice full-text em português) |
| `20261130000101_crm.sql` | `app.is_business_workspace()`; `crm_stages` (6 padrão em workspace empresa/profissional), `crm_accounts` (lead/cliente, vínculo opcional a contato do mesmo workspace), `crm_opportunities` (Perdido exige motivo; Ganho vira cliente), `crm_opportunity_events`, `crm_proposals`/`crm_proposal_items` (numeração por workspace; itens e totais só via `crm_set_proposal_items`; status auditado); módulo `crm` com leitura para visualizador |
| `20261130000102_business_finance.sql` | `biz_cost_centers`, `biz_categories` (grupo da DRE; 9 padrão), `biz_titles` (a pagar/receber; saldo e status mantidos pelo banco), `biz_title_payments` (baixa via `biz_register_payment` com trava e idempotência; estorno sem apagar); separado de `transactions` |
| `20261130000201_automation_rules_v2.sql` | `automation_flows`, `automation_flow_versions` (imutáveis), `automation_flow_runs` (versão usada; único por evento), `automation_artifacts` (base do anti-loop); `documents.expires_on`; RLS só do dono, execução só pelo servidor |
| `20261130000202_insights.sql` | `insights` (único por workspace+usuário+tipo+período; origem, fórmula e entradas; o cliente só altera status/tarefa/dispensa) |
| `20261130000301_document_folders_expiry.sql` | `document_folders` (hierarquia até 6 níveis, sem ciclo, sem compartilhada dentro de privada); `documents.folder_id/title/expires_on/alert_days_before/extracted_text`; tipos ampliados; `app.fold_pt()` e `search_vector` full-text em português sem acento |
| `20261130000302_trips.sql` | `trips`, `trip_participants`, `trip_itinerary_items`, `trip_budget_lines`, `trip_expenses` (vínculo a lançamento existente, sem duplicar), `trip_checklist_items`; `trip_spent_entries()`; viagem privada só para dono e participantes |
| `20261130000401_budget_alert_template.sql` | modelo de automação `budget_alert` aceito em `automation_rules.template` |
| `20261130000402_shared_authorship_set_null.sql` | autoria em conteúdo compartilhado (comentários, notas, itens de compras, CRM, títulos e baixas, viagens) passa a `on delete set null`; trigger `zz_*_author_erasure` permite a autoria virar nula só quando o autor foi excluído |
| `20261130000403_retention_flag.sql` | flag `lgpd.retention_purge` (desligada) para o expurgo diário por retenção |
| `20261130000501_document_channel_source.sql` | `documents.source` (upload/whatsapp) e `source_message_id` com índice único: reentrega não duplica |
| `20261130000801_delivery_read_status.sql` | estado `read` em `notification_deliveries` e índice por (provedor, mensagem) para aplicar status de entrega |
| `20261130000901_assistant_default_name.sql` | rebranding Appassessor: default de `profiles.assistant_name` passa a "Assessora" (só contas novas; nomes gravados não mudam) |
| `20261130191002_reminder_anchor_day.sql` | `reminders.anchor_day`: dia do mês original do lembrete mensal (HML-02 #9); backfill pelo dia local do próximo disparo |
| `20261130191425_storage_deletion_queue.sql` | `storage_deletions` (fila interna, RLS sem política, só service_role) + trigger `after delete` em `documents` que enfileira o objeto do bucket, inclusive em cascata (HML-02 #7) |
| `20261130192032_revoke_anon_internal_functions.sql` | tira `execute` de `anon` nas funções security definer de usuário logado; `search_path` fixo em funções do schema `app` (advisor Supabase) |
| `20261130194327_documents_storage_path_tenant.sql` | check `documents_storage_path_tenant` (`<workspace_id>/<owner_id>/…`) e trigger de limpeza só enfileira caminho do próprio titular (revisão independente HML-02) |
| `20261130000601_asaas_payments.sql` | `payment_operations` (cobrança/assinatura; só o solicitante lê, CPF/CNPJ sem acesso pelo cliente e apagado após uso), `request_payment_operation()` (confirmação explícita, valor e cliente derivados no banco, dedupe), baixa do webhook só via service role, `subscriptions.asaas_last_paid_on` |
| `20261130000701_gmail_bill_suggestions.sql` | provedores `google_gmail`/`google_drive` em `integrations`; `gmail_bill_suggestions` (só o mínimo do e-mail: id, assunto ≤120, remetente, data, linha digitável, valor, vencimento; RLS só do titular; dados extraídos imutáveis; decisão única; um boleto = uma sugestão) |
| `20261130000702_document_drive_source.sql` | `documents.source` aceita `google_drive` (dedupe pelo índice existente) |
| `20261201104952_single_plan_complete.sql` | Plano único `complete` (R$ 21,90/mês, 14 dias de teste, todas as features, todos os tipos de workspace); `essential`/`premium`/`family`/`business`/`executive` com `is_public=false, active=false` (preservados); só trials migram para `complete` (pagas intocadas); `app.handle_new_user` e `create_workspace` sempre criam em `complete`; grants de `create_workspace` reafirmados (sem `anon`) |
| `20261201184900_owner_control_center.sql` | Papéis administrativos (`platform_admins.role` em 7 valores + `status`), trava do último Owner com lock; `admin_preferences`, `admin_alert_states`, `admin_cost_entries` (câmbio identificado), `admin_simulations`, `plan_price_versions` (só novas assinaturas), cortesia (`subscriptions.comp_*`) e suspensão (`workspaces.admin_suspended_*`, protegida contra o titular) refletidas em `app.entitled`; CMS `site_content_versions` + bucket `site-media`; `email_template_versions`; `admin_automation_rules/runs` (idempotente); suporte (`priority`, `category`, `assignee_id`, `due_at`, status ampliados, `support_case_notes`, `support_quick_replies`); crescimento (`marketing_campaigns`, `affiliates`, `referrals`, `signup_attributions`, `site_event_counts` anônimo); auditoria somente inclusão; flag `admin.require_mfa` desligada. Todas as tabelas novas: RLS sem política e sem grant para anon/authenticated |
| `20261127000005_saas_plans.sql` | `plan_features` (catálogo de entitlements; `core` nunca bloqueia), colunas de plano (anual, teste, ativo, destaque, tipos de workspace), plano `business`, `coupons` (só service role), `plan_addons`/`subscription_addons`, `app.entitled()`, `app.plan_limit()` (plano + add-ons), trigger que sincroniza `workspaces.plan_id` com a assinatura, `create_workspace`/novo usuário com trial do plano |

## Convenções

- PK `uuid` (`gen_random_uuid()`), `created_at`/`updated_at` (`timestamptz`, trigger).
- Todo recurso de negócio: `workspace_id` + `owner_id` + `visibility` (`private` | `workspace`).
- Índices compostos por workspace (ex.: `transactions (workspace_id, occurred_on desc)`).
- Datas/horas em UTC; `profiles.timezone` (padrão `America/Sao_Paulo`) para apresentação e cálculo.
- Dinheiro em centavos `bigint`; datas de competência como `date`.
- Soft-delete (`deleted_at`) em transactions, contacts, documents, workspaces.
- `on delete cascade` a partir de `auth.users` → exclusão de conta remove dados do titular.

## Dedupe e idempotência

| Onde | Chave |
|---|---|
| Lançamentos, eventos, tarefas, contatos, lembretes | `unique (workspace_id, idempotency_key)` |
| Mensagens de canal | `unique (provider, provider_message_id)` |
| Execuções de ferramenta | `unique (workspace_id, idempotency_key)` |
| Webhooks válidos | `unique (provider, provider_event_id)` |
| Automações | `unique (rule_id, occurrence_key)` |
| Notificações | `unique (user_id, dedupe_key)` |
| E-mails | `unique (idempotency_key)` = hash(template+destinatário+evento) |
| Eventos Google | `unique (workspace_id, external_provider, external_id)` |
