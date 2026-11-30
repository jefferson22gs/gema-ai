# ERD — modelo entidade-relacionamento

Extraído de `supabase/migrations/*.sql` (ordem lexical). Cada diagrama mostra só a chave primária, as chaves
estrangeiras **declaradas** e as colunas principais que existem de fato. Convenções gerais (centavos `bigint`,
`created_at`/`updated_at`, `visibility`, idempotência) estão em [`DB_SCHEMA.md`](DB_SCHEMA.md); políticas em
[`RLS_AND_SECURITY.md`](RLS_AND_SECURITY.md).

Migrations ainda **não commitadas** (presentes no disco, `git status` = `??`), marcadas como "(não commitado)":

- `20261130000101_crm.sql` — CRM empresarial (BIZ-01)
- `20261130000102_business_finance.sql` — financeiro empresarial (BIZ-02)
- `20261130000301_document_folders_expiry.sql` — pastas, vencimento e busca de documentos (DOC-02)
- `20261130000302_trips.sql` — planejamento de viagem (TRV-01), criada em paralelo durante esta documentação

Legenda das tabelas de cobertura:

- **RLS** — resumo da política. `can_read`/`can_write` = `app.can_read/app.can_write(workspace_id, visibility, owner_id)`;
  `can(m, a)` = `app.can(workspace_id, módulo, ação)`; "server-only" = RLS ligada e sem grants para `authenticated`/`anon`.
- **Teste de isolamento** — "Sim" quando um teste em `tests/db/` verifica explicitamente que outro usuário/workspace
  (ou `anon`) não lê/escreve; "Parcial" quando a tabela é exercitada em `tests/db/` mas sem caso de acesso cruzado;
  "Não" quando não há teste em `tests/db/`. Todas as tabelas são cobertas pelo teste genérico
  "toda tabela pública tem RLS habilitada" (`tests/db/rls.test.ts`), que aplica **todas** as migrations do disco
  (`tests/db/harness.ts` lê o diretório inteiro).

`auth_users` representa `auth.users` do Supabase Auth (nome sem ponto por limitação do Mermaid).

---

## 1. Identidade e tenancy

```mermaid
erDiagram
  auth_users ||--|| profiles : "id"
  auth_users ||--|| user_preferences : "user_id"
  auth_users ||--o{ consent_records : "user_id"
  auth_users ||--o| platform_admins : "user_id"
  auth_users ||--o{ workspace_members : "user_id"
  auth_users ||--o{ workspaces : "created_by"
  plans ||--o{ workspaces : "plan_id"
  workspaces ||--o{ workspace_members : "workspace_id"
  workspaces ||--o{ workspace_invitations : "workspace_id"
  auth_users ||--o{ workspace_invitations : "invited_by / accepted_by"
  workspaces ||--o{ support_cases : "workspace_id"
  auth_users ||--o{ support_cases : "opened_by"
  support_cases ||--o{ support_access_grants : "support_case_id"
  workspaces ||--o{ support_access_grants : "workspace_id"
  auth_users ||--o{ support_access_grants : "operator_id"
  workspaces ||--o{ audit_logs : "workspace_id"

  profiles {
    uuid id PK, FK
    text full_name
    text email
    text phone_e164
    text timezone
    text assistant_name
  }
  user_preferences {
    uuid user_id PK, FK
    time briefing_time
    jsonb channels
    bool memory_enabled
  }
  consent_records {
    uuid id PK
    uuid user_id FK
    text consent_type
    bool granted
    text version
    text source
  }
  workspaces {
    uuid id PK
    text name
    text kind "personal family professional business"
    uuid created_by FK
    text plan_id FK
    int ai_retention_days
    timestamptz deleted_at
  }
  workspace_members {
    uuid workspace_id PK, FK
    uuid user_id PK, FK
    text role
    jsonb permissions
  }
  workspace_invitations {
    uuid id PK
    uuid workspace_id FK
    text email
    text role
    text token_hash
    uuid invited_by FK
    uuid accepted_by FK
    jsonb permissions
    timestamptz expires_at
    timestamptz revoked_at
  }
  role_permissions {
    text role PK
    text module PK
    text action PK
  }
  platform_admins {
    uuid user_id PK, FK
    text role "super_admin support"
  }
  support_cases {
    uuid id PK
    uuid workspace_id FK
    uuid opened_by FK
    text subject
    text status
    timestamptz data_access_granted_until
  }
  support_access_grants {
    uuid id PK
    uuid support_case_id FK
    uuid workspace_id FK
    uuid operator_id FK
    text justification
    text scope
    timestamptz expires_at
  }
  audit_logs {
    bigint id PK
    uuid workspace_id FK
    uuid actor_id "sem FK"
    text actor_type
    text action
    jsonb metadata
    inet ip
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `profiles` | `…02_identity_tenancy` | só o próprio (`id = auth.uid()`), leitura e update | Parcial (`rls.test.ts` cadastro; `account-deletion.test.ts`) |
| `user_preferences` | `…02_identity_tenancy` | só o próprio | Parcial (`memories.test.ts`) |
| `consent_records` | `…02_identity_tenancy` | só o próprio; insert do próprio | **Não** |
| `workspaces` | `…02`, kind ampliado em `20261127000003` | leitura `is_member`; update admin | Sim (`rls.test.ts`) |
| `workspace_members` | `…02`, papéis em `20261127000003`, `20261129000004` | leitura membro; escrita só via `set_member_permissions()` / gestão | Sim (`roles-invitations.test.ts`, `rls.test.ts`) |
| `workspace_invitations` | `…02`, `20261127000003` | `members.manage` | Sim (`roles-invitations.test.ts`) |
| `role_permissions` | `20261127000003` | leitura para todo autenticado (catálogo); sem escrita | Não (catálogo público por desenho) |
| `platform_admins` | `…02` | server-only | Sim (`rls.test.ts`) |
| `audit_logs` | `…02` | leitura admin do workspace; escrita só `write_audit()` | Parcial (vários testes conferem registros) |
| `support_cases` | `…02` | quem abriu ou admin | **Não** (só `tests/integrations/inbox.test.ts`) |
| `support_access_grants` | `20261127000004_live_inbox` | leitura admin do workspace; escrita server-only | **Não** (só `tests/integrations/inbox.test.ts`) |

---

## 2. Finanças

### 2.1 Núcleo pessoal (lançamentos, cartões, metas, dívidas, patrimônio)

```mermaid
erDiagram
  workspaces ||--o{ financial_accounts : "workspace_id"
  workspaces ||--o{ categories : "workspace_id (nulo = global)"
  workspaces ||--o{ transactions : "workspace_id"
  financial_accounts ||--o{ transactions : "account_id / counterpart_account_id"
  categories ||--o{ transactions : "category_id"
  recurring_transactions ||--o{ transactions : "recurring_id"
  transactions ||--o{ transactions : "reverses_id"
  documents ||--o{ transactions : "document_id"
  credit_cards ||--o{ transactions : "card_id"
  credit_card_bills ||--o{ transactions : "card_bill_id"
  credit_cards ||--o{ credit_card_bills : "card_id"
  financial_accounts ||--o{ credit_cards : "payment_account_id"
  categories ||--o{ recurring_transactions : "category_id"
  financial_accounts ||--o{ recurring_transactions : "account_id"
  categories ||--o{ budgets : "category_id"
  goals ||--o{ goal_contributions : "goal_id"
  recurring_transactions ||--o{ recurring_candidates : "recurring_id"
  categories ||--o{ categorization_rules : "category_id"
  workspaces ||--o{ debts : "workspace_id"
  workspaces ||--o{ assets : "workspace_id"
  workspaces ||--o{ net_worth_snapshots : "workspace_id"

  transactions {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text visibility
    text kind "expense income transfer refund card_payment"
    text status "paid pending projected reconciled cancelled reversed"
    bigint amount_cents
    date occurred_on
    uuid account_id FK
    uuid category_id FK
    uuid card_id FK
    uuid card_bill_id FK
    uuid recurring_id FK
    uuid reverses_id FK
    uuid document_id FK
    uuid installment_group_id "sem FK"
    text external_source
    text external_id
    text idempotency_key
  }
  financial_accounts {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text kind
    bigint opening_balance_cents
  }
  categories {
    uuid id PK
    uuid workspace_id FK
    text slug
    text kind
  }
  recurring_transactions {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    bigint amount_cents
    text frequency
    date next_occurrence
  }
  budgets {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    uuid category_id FK
    date month
    bigint limit_cents
  }
  credit_cards {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text last4
    bigint limit_cents
    int closing_day
    int due_day
    uuid payment_account_id FK
  }
  credit_card_bills {
    uuid id PK
    uuid card_id FK
    uuid workspace_id FK
    text reference "AAAA-MM"
    date due_date
    text status
    bigint paid_cents
  }
  goals {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text kind
    bigint target_cents
    date deadline
  }
  goal_contributions {
    uuid id PK
    uuid goal_id FK
    uuid workspace_id FK
    bigint amount_cents
    date contributed_on
  }
  debts {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text creditor
    bigint balance_cents
    numeric monthly_rate
    text terms_source
  }
  recurring_candidates {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text merchant_key
    int interval_days
    text status
    uuid recurring_id FK
  }
  categorization_rules {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text pattern
    uuid category_id FK
    text origin
  }
  assets {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text kind
    bigint value_cents
  }
  net_worth_snapshots {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    date snapshot_on
    bigint net_worth_cents "gerada"
  }
```

Todas as tabelas acima também têm `owner_id → auth_users` (omitido no diagrama por legibilidade).

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `transactions` | `…03_domain_core`, `20261126000001_finance_core` | `can_read`/`can_write`; trigger `assert_same_workspace` | Sim (`rls.test.ts`, `finance-core.test.ts`, `business-finance.test.ts`) |
| `financial_accounts` | `…03` | `can_read`/`can_write` | Parcial (`statement-import.test.ts`: conta de outro workspace recusada) |
| `categories` | `…03` | globais só leitura; do workspace por papel | Parcial (`statement-import.test.ts`) |
| `recurring_transactions` | `…03` | `can_read`/`can_write` | **Não** |
| `budgets` | `…03` | `can_read`/`can_write` | **Não** |
| `credit_cards`, `credit_card_bills` | `20261126000001` | `can_read`/`can_write`; mesmo workspace | Sim (`finance-core.test.ts`) |
| `goals` | `20261126000001` | `can_read`/`can_write` | Sim (`finance-core.test.ts`) |
| `goal_contributions` | `20261126000001` | herda acesso da meta | Parcial (`finance-core.test.ts`, via serviço) |
| `debts` | `20261126000001` | `can_read`/`can_write` | Sim (`finance-core.test.ts`, via serviço) |
| `recurring_candidates` | `20261126000001` | `can_read`/`can_write` | Sim (`finance-core.test.ts`) |
| `categorization_rules` | `20261126000001` | `can_read`/`can_write` | Sim (`statement-import.test.ts`, via serviço) |
| `assets`, `net_worth_snapshots` | `20261126000001` | `can_read`/`can_write` | Sim (`patrimony.test.ts`, via serviço) |

### 2.2 Open Finance (somente leitura)

```mermaid
erDiagram
  workspaces ||--o{ bank_connections : "workspace_id"
  bank_connections ||--o{ bank_accounts : "connection_id"
  bank_connections ||--o{ bank_sync_logs : "connection_id"
  bank_accounts ||--o{ balance_snapshots : "bank_account_id"
  bank_accounts ||--o| bank_sync_cursors : "bank_account_id"
  financial_accounts ||--o{ bank_accounts : "financial_account_id"
  credit_cards ||--o{ bank_accounts : "credit_card_id"

  bank_connections {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text provider "pluggy belvo"
    text external_item_id
    text institution_name
    text status
    timestamptz consent_expires_at
    bool is_sandbox
  }
  bank_accounts {
    uuid id PK
    uuid connection_id FK
    uuid workspace_id FK
    uuid owner_id FK
    text external_account_id
    text kind "bank credit"
    text number_masked
    bigint balance_cents
    timestamptz balance_at
    uuid financial_account_id FK
    uuid credit_card_id FK
  }
  balance_snapshots {
    bigint id PK
    uuid bank_account_id FK
    bigint balance_cents
    timestamptz captured_at
  }
  bank_sync_logs {
    bigint id PK
    uuid connection_id FK
    text trigger
    text status
    int transactions_created
  }
  bank_sync_cursors {
    uuid bank_account_id PK, FK
    text cursor
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `bank_connections` | `20261127000001_open_finance` | `can_read`; update do dono | Parcial (`patrimony.test.ts`, `saas-plans.test.ts`) |
| `bank_accounts` | `20261127000001` | `can_read` | Parcial (`patrimony.test.ts`) |
| `balance_snapshots` | `20261127000001` | leitura de quem lê a conta | **Não** (só `tests/integrations/open-finance.test.ts`) |
| `bank_sync_logs` | `20261127000001` | só o dono | **Não** (só `tests/integrations/open-finance.test.ts`) |
| `bank_sync_cursors` | `20261127000001` | server-only | **Não** |

### 2.3 Família: despesas compartilhadas

```mermaid
erDiagram
  workspaces ||--o{ shared_expenses : "workspace_id"
  auth_users ||--o{ shared_expenses : "created_by / paid_by"
  transactions ||--o{ shared_expenses : "transaction_id"
  shared_expenses ||--o{ shared_expense_shares : "expense_id"
  auth_users ||--o{ shared_expense_shares : "user_id"
  workspaces ||--o{ settlements : "workspace_id"
  auth_users ||--o{ settlements : "from_user / to_user / created_by"

  shared_expenses {
    uuid id PK
    uuid workspace_id FK
    uuid paid_by FK
    uuid created_by FK
    bigint amount_cents
    date spent_on
    text split_mode
    uuid transaction_id FK
  }
  shared_expense_shares {
    uuid expense_id PK, FK
    uuid user_id PK, FK
    bigint amount_cents
  }
  settlements {
    uuid id PK
    uuid workspace_id FK
    uuid from_user FK
    uuid to_user FK
    bigint amount_cents
    timestamptz confirmed_at
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `shared_expenses`, `shared_expense_shares`, `settlements` | `20261129000002_shared_expenses` | só quem pagou ou participa; escrita via `register_shared_expense()` | Sim (`shared-expenses.test.ts`) |

### 2.4 CRM empresarial (não commitado)

```mermaid
erDiagram
  workspaces ||--o{ crm_stages : "workspace_id"
  workspaces ||--o{ crm_accounts : "workspace_id"
  contacts ||--o{ crm_accounts : "contact_id"
  auth_users ||--o{ crm_accounts : "created_by / responsible_id"
  crm_accounts ||--o{ crm_opportunities : "account_id"
  crm_stages ||--o{ crm_opportunities : "stage_id"
  auth_users ||--o{ crm_opportunities : "created_by / assignee_id"
  crm_opportunities ||--o{ crm_opportunity_events : "opportunity_id"
  crm_stages ||--o{ crm_opportunity_events : "from_stage_id / to_stage_id"
  crm_accounts ||--o{ crm_proposals : "account_id"
  crm_opportunities ||--o{ crm_proposals : "opportunity_id"
  crm_proposals ||--o{ crm_proposal_items : "proposal_id"

  crm_stages {
    uuid id PK
    uuid workspace_id FK
    text name
    int position
    text outcome "open won lost"
  }
  crm_accounts {
    uuid id PK
    uuid workspace_id FK
    uuid created_by FK
    text kind "lead customer"
    text name
    text email
    text phone_e164
    text tax_id "CPF ou CNPJ"
    uuid contact_id FK
    uuid responsible_id FK
  }
  crm_opportunities {
    uuid id PK
    uuid workspace_id FK
    uuid account_id FK
    uuid stage_id FK
    bigint amount_cents
    uuid assignee_id FK
    timestamptz closed_at
  }
  crm_opportunity_events {
    uuid id PK
    uuid opportunity_id FK
    uuid from_stage_id FK
    uuid to_stage_id FK
    uuid actor_id FK
  }
  crm_proposals {
    uuid id PK
    uuid workspace_id FK
    uuid account_id FK
    uuid opportunity_id FK
    int number
    text status
    bigint total_cents
  }
  crm_proposal_items {
    uuid id PK
    uuid proposal_id FK
    int position
    bigint quantity_milli
    bigint unit_price_cents
    bigint line_total_cents
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `crm_stages`, `crm_accounts`, `crm_opportunities` | `20261130000101_crm` (não commitado) | `can('crm', read/write/delete)`; insert só em workspace `business`/`professional` | Sim (`crm.test.ts`, não commitado) |
| `crm_opportunity_events` | idem | leitura `crm.read`; escrita só por gatilho | Sim (`crm.test.ts`) |
| `crm_proposals`, `crm_proposal_items` | idem | `crm.*`; totais/itens só por `crm_set_proposal_items()` | Sim (`crm.test.ts`) |

### 2.5 Financeiro empresarial (não commitado)

```mermaid
erDiagram
  workspaces ||--o{ biz_cost_centers : "workspace_id"
  workspaces ||--o{ biz_categories : "workspace_id"
  workspaces ||--o{ biz_titles : "workspace_id"
  crm_accounts ||--o{ biz_titles : "crm_account_id"
  biz_categories ||--o{ biz_titles : "category_id"
  biz_cost_centers ||--o{ biz_titles : "cost_center_id"
  biz_titles ||--o{ biz_title_payments : "title_id"
  auth_users ||--o{ biz_title_payments : "created_by / reversed_by"

  biz_cost_centers {
    uuid id PK
    uuid workspace_id FK
    text name
    text code
  }
  biz_categories {
    uuid id PK
    uuid workspace_id FK
    text name
    text dre_group
  }
  biz_titles {
    uuid id PK
    uuid workspace_id FK
    uuid created_by FK
    text kind "payable receivable"
    text counterparty_name
    uuid crm_account_id FK
    bigint amount_cents
    bigint paid_cents
    date competence_date
    date due_date
    text status
  }
  biz_title_payments {
    uuid id PK
    uuid title_id FK
    bigint amount_cents
    date paid_on
    timestamptz reversed_at
    uuid reversed_by FK
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `biz_cost_centers`, `biz_categories`, `biz_titles`, `biz_title_payments` | `20261130000102_business_finance` (não commitado) | `can('finance', read/write/delete)`; baixa só via `biz_register_payment` | Sim (`business-finance.test.ts`, não commitado) |

---

## 3. Agenda, tarefas, hábitos, compras e viagens

```mermaid
erDiagram
  workspaces ||--o{ contacts : "workspace_id"
  workspaces ||--o{ calendar_events : "workspace_id"
  workspaces ||--o{ calendar_sync_state : "workspace_id"
  auth_users ||--o{ calendar_sync_state : "user_id"
  workspaces ||--o{ booking_pages : "workspace_id"
  booking_pages ||--o{ bookings : "page_id"
  calendar_events ||--o{ bookings : "calendar_event_id"
  workspaces ||--o{ task_lists : "workspace_id"
  workspaces ||--o{ projects : "workspace_id"
  task_lists ||--o{ tasks : "list_id"
  projects ||--o{ tasks : "project_id"
  contacts ||--o{ tasks : "contact_id"
  tasks ||--o{ tasks : "depends_on"
  auth_users ||--o{ tasks : "owner_id / assignee_id"
  tasks ||--o{ task_comments : "task_id"
  workspaces ||--o{ reminders : "workspace_id"
  habits ||--o{ habit_logs : "habit_id"
  shopping_lists ||--o{ shopping_items : "list_id"
  auth_users ||--o{ shopping_items : "added_by / checked_by"

  contacts {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text name
    text phone_e164
    text email
    text google_resource_name
  }
  calendar_events {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text title
    timestamptz starts_at
    timestamptz ends_at
    jsonb attendees
    text external_id
    text sync_status
  }
  calendar_sync_state {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text calendar_id
    text sync_token
  }
  booking_pages {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text slug
    int duration_minutes
    jsonb weekly_hours
  }
  bookings {
    uuid id PK
    uuid page_id FK
    uuid owner_id FK
    text guest_name
    text guest_email
    text cancel_token_hash
    uuid calendar_event_id FK
    text client_key
  }
  task_lists {
    uuid id PK
    uuid workspace_id FK
    text name
  }
  projects {
    uuid id PK
    uuid workspace_id FK
    text name
    text status
  }
  tasks {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    uuid assignee_id FK
    uuid list_id FK
    uuid project_id FK
    uuid contact_id FK
    uuid depends_on FK
    text title
    text stage "todo doing done"
    jsonb checklist
    timestamptz due_at
  }
  task_comments {
    uuid id PK
    uuid task_id FK
    uuid author_id FK
    text body
  }
  reminders {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    timestamptz remind_at
    text related_type
    uuid related_id "polimórfico, sem FK"
  }
  habits {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text frequency
    int target_per_period
  }
  habit_logs {
    uuid habit_id PK, FK
    date done_on PK
    uuid owner_id FK
  }
  shopping_lists {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text name
  }
  shopping_items {
    uuid id PK
    uuid list_id FK
    text name_key
    timestamptz checked_at
  }
```

Viagens (não commitado — `20261130000302_trips.sql`):

```mermaid
erDiagram
  workspaces ||--o{ trips : "workspace_id"
  trips ||--o{ trip_participants : "trip_id"
  auth_users ||--o{ trip_participants : "user_id / added_by"
  trips ||--o{ trip_itinerary_items : "trip_id"
  trips ||--o{ trip_budget_lines : "trip_id"
  trips ||--o{ trip_expenses : "trip_id"
  transactions ||--o| trip_expenses : "transaction_id (único)"
  trips ||--o{ trip_checklist_items : "trip_id"
  documents ||--o{ trip_checklist_items : "document_id"

  trips {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text visibility
    text destination
    date starts_on
    date ends_on
  }
  trip_participants {
    uuid trip_id PK, FK
    uuid user_id PK, FK
    uuid added_by FK
  }
  trip_itinerary_items {
    uuid id PK
    uuid trip_id FK
    date day
    text title
    text place
  }
  trip_budget_lines {
    uuid id PK
    uuid trip_id FK
    text category
    bigint planned_cents
  }
  trip_expenses {
    uuid id PK
    uuid trip_id FK
    uuid transaction_id FK
    uuid linked_by FK
  }
  trip_checklist_items {
    uuid id PK
    uuid trip_id FK
    text section
    uuid document_id FK
    uuid checked_by FK
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `contacts`, `calendar_events` | `…03_domain_core` | `can_read`/`can_write` | Sim (`rls.test.ts`) |
| `calendar_sync_state` | `…03` | leitura do próprio; escrita server-only | **Não** (só `tests/integrations/google.test.ts`) |
| `booking_pages`, `bookings` | `20261127000007_public_booking` | dono; `anon` só por funções `security definer` | Sim (`booking.test.ts`) |
| `tasks` | `…03`, `20261127000008_task_workflow` | `can_read`/`can_write` + responsável (`assignee_id`) | Sim (`task-workflow.test.ts`, `roles-invitations.test.ts`) |
| `task_comments` | `20261127000008` | lê quem vê a tarefa; escreve quem edita; sem update/delete | Sim (`task-workflow.test.ts`) |
| `task_lists`, `projects` | `…03` | `can_read`/`can_write` | **Não** |
| `reminders` | `…03` | `can_read`/`can_write` | **Não** (só `tests/ai` e `tests/integrations`) |
| `habits`, `habit_logs` | `20261129000003_habits` | só o dono escreve; leitura `can_read` | Sim (`habits.test.ts`) |
| `shopping_lists`, `shopping_items` | `20261129000001`, `20261129000004` | `app.shopping_list_access` + módulo tarefas | Sim (`shopping.test.ts`) |
| `trips` e filhas | `20261130000302_trips` (não commitado) | `app.trip_access` / `app.trip_manage` (módulo `calendar`) | **Não** (nenhum `tests/db/*trip*` no disco) |

---

## 4. Documentos

```mermaid
erDiagram
  workspaces ||--o{ documents : "workspace_id"
  auth_users ||--o{ documents : "owner_id"
  documents ||--o{ document_extractions : "document_id"
  document_folders ||--o{ documents : "folder_id"
  document_folders ||--o{ document_folders : "parent_id"
  documents ||--o{ transactions : "document_id"

  documents {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text visibility
    text storage_path
    text file_name
    text mime_type
    int size_bytes
    text kind
    date retention_until
    uuid folder_id FK "não commitado"
    date expires_on "não commitado"
    text extracted_text "não commitado"
    tsvector search_vector "não commitado, gerada"
  }
  document_extractions {
    uuid id PK
    uuid document_id FK
    uuid owner_id FK
    jsonb extracted
    numeric confidence
    text review_status
  }
  document_folders {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    uuid parent_id FK
    text visibility
    text name
  }
```

Arquivos binários ficam no bucket privado `documents` do Supabase Storage (`20261119000006_storage_and_reference_data.sql`).

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `documents` (+ `storage.objects`) | `…04_platform_ops`, colunas novas em `20261130000301` (não commitado) | `can_read`/`can_write`; storage pelo caminho | Sim (`rls.test.ts`) |
| `document_extractions` | `…04` | mesmo acesso do documento; insert/delete server-only | **Não** |
| `document_folders` | `20261130000301` (não commitado) | `can_read`/`can_write` + módulo `documents`; gatilho de árvore | **Não** |

---

## 5. Canais, IA, automações e notificações

```mermaid
erDiagram
  workspaces ||--o{ integrations : "workspace_id"
  auth_users ||--o{ integrations : "user_id"
  integrations ||--o| encrypted_oauth_tokens : "integration_id"
  auth_users ||--o{ oauth_states : "user_id"
  auth_users ||--o{ channel_accounts : "user_id"
  auth_users ||--o{ channel_link_codes : "user_id"
  workspaces ||--o{ conversations : "workspace_id"
  auth_users ||--o{ conversations : "owner_id / assigned_to"
  conversations ||--o{ messages : "conversation_id"
  conversations ||--o{ conversation_notes : "conversation_id"
  conversations ||--o{ ai_tool_executions : "conversation_id"
  messages ||--o{ ai_tool_executions : "message_id"
  conversations ||--o{ execution_plans : "conversation_id"
  messages ||--o{ execution_plans : "message_id"
  execution_plans ||--o{ execution_plan_steps : "plan_id"
  ai_tool_executions ||--o{ execution_plan_steps : "execution_id"
  messages ||--o{ ai_memories : "source_message_id"
  workspaces ||--o{ ai_usage : "workspace_id"
  workspaces ||--o{ automation_rules : "workspace_id"
  automation_rules ||--o{ automation_runs : "rule_id"
  auth_users ||--o{ notification_outbox : "user_id"
  notification_outbox ||--o{ notification_deliveries : "outbox_id"
  auth_users ||--o{ push_subscriptions : "user_id"
  workspaces ||--o{ email_messages : "workspace_id"

  integrations {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text provider
    text status
    text_array scopes
  }
  encrypted_oauth_tokens {
    uuid integration_id PK, FK
    text ciphertext "AES-256-GCM"
    int key_version
  }
  oauth_states {
    text state_hash PK
    uuid user_id FK
    text code_verifier
    timestamptz expires_at
  }
  channel_accounts {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text provider
    text address
    text status
    bool show_balances
    timestamptz revoked_at
  }
  channel_link_codes {
    uuid id PK
    uuid user_id FK
    text code_hash
    timestamptz expires_at
    text used_by_address
  }
  channel_link_attempts {
    bigint id PK
    text provider
    text address
    bool success
  }
  provider_webhook_events {
    bigint id PK
    text provider
    text provider_event_id
    bool signature_valid
    jsonb payload
  }
  conversations {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text channel
    text mode "ai human copilot paused"
    uuid assigned_to FK
    int lock_version
  }
  messages {
    uuid id PK
    uuid conversation_id FK
    uuid owner_id FK
    uuid author_id FK
    text role
    text content
    text modality
    text provider_message_id
  }
  conversation_notes {
    uuid id PK
    uuid conversation_id FK
    uuid author_id FK
    text body
  }
  ai_tool_executions {
    uuid id PK
    uuid workspace_id FK
    uuid actor_id FK
    text tool_name
    jsonb arguments
    text status
    smallint risk_level
    text args_hash
    text decision
  }
  execution_plans {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text request_text
    text status
    text trace_id
  }
  execution_plan_steps {
    uuid plan_id PK, FK
    int position PK
    text tool_name
    uuid execution_id FK
  }
  ai_memories {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text category
    text content
    text source
    bool pinned
  }
  ai_usage {
    bigint id PK
    uuid workspace_id FK
    uuid user_id FK
    text model
    text agent
    int input_tokens
    int output_tokens
    numeric estimated_cost_usd
    uuid plan_id "sem FK"
  }
  automation_rules {
    uuid id PK
    uuid workspace_id FK
    uuid owner_id FK
    text template
    timestamptz next_run_at
  }
  automation_runs {
    uuid id PK
    uuid rule_id FK
    text occurrence_key
    text status
    int attempts
  }
  notification_outbox {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text kind
    text dedupe_key
    text status
    timestamptz read_at
  }
  notification_deliveries {
    uuid id PK
    uuid outbox_id FK
    text channel
    text status
  }
  email_messages {
    uuid id PK
    uuid workspace_id FK
    text idempotency_key
    text to_email
    text status
  }
  push_subscriptions {
    uuid id PK
    uuid user_id FK
    text endpoint
    text user_agent
  }
```

`ai_model_routes` e `agent_prompt_versions` (configuração do Super Admin) aparecem na seção 6.

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `integrations` | `…04_platform_ops` | leitura do próprio; escrita server-only | **Não** (só `tests/integrations/google.test.ts`) |
| `encrypted_oauth_tokens` | `…04` | server-only | Sim (`rls.test.ts`) |
| `oauth_states` | `…04` | server-only | **Não** |
| `channel_accounts` | `…04`, `20261127000002_whatsapp_linking` | leitura do próprio; update só preferências | **Não** (só `tests/integrations/*`) |
| `channel_link_codes`, `channel_link_attempts` | `20261127000002` | server-only | **Não** (só `tests/integrations/whatsapp-linking.test.ts`) |
| `provider_webhook_events` | `…04` | server-only | Sim (`rls.test.ts`) |
| `conversations`, `messages` | `…04`, `20261127000004_live_inbox` | sempre do titular | Sim (`rls.test.ts`) |
| `conversation_notes` | `20261127000004` | dono da conversa | **Não** (só `tests/integrations/inbox.test.ts`) |
| `ai_tool_executions` | `…04`, `20261126000002_approvals` | do próprio ator; risco 4 nunca `succeeded` (check) | **Não** (só `tests/ai/*`) |
| `execution_plans`, `execution_plan_steps` | `20261130000001_ai_plans_routing` | leitura do titular; escrita server-only | **Não** (só `tests/ai/plans-routing.test.ts`) |
| `ai_memories` | `20261130000004_ai_memories` | estritamente do titular por workspace | Sim (`memories.test.ts`) |
| `ai_usage` | `…04`, `20261130000001` | próprio ou admin | Parcial (`cost-report.test.ts`) |
| `automation_rules` | `…04` | do dono | **Não** (só `tests/integrations/automations.test.ts`) |
| `automation_runs` | `…04` | leitura do dono da regra; escrita server-only | **Não** |
| `notification_outbox` | `…04` | do destinatário; insert/delete server-only | Parcial (`booking.test.ts`, `shared-expenses.test.ts`) |
| `notification_deliveries` | `…04` | server-only | **Não** |
| `email_messages` | `…04` | server-only | Sim (`rls.test.ts`) |
| `push_subscriptions` | `…04` | server-only | Sim (`push-subscriptions.test.ts`) |

---

## 6. Billing e administração

```mermaid
erDiagram
  plans ||--o{ subscriptions : "plan_id"
  workspaces ||--|| subscriptions : "workspace_id (único)"
  subscriptions ||--o{ subscription_addons : "subscription_id"
  plan_addons ||--o{ subscription_addons : "addon_id"
  workspaces ||--o{ billing_events : "workspace_id"
  auth_users ||--o{ idempotency_keys : "user_id"
  auth_users ||--o{ provider_cost_rates : "created_by"
  auth_users ||--o{ ai_model_routes : "updated_by"
  auth_users ||--o{ agent_prompt_versions : "created_by"
  auth_users ||--o{ feature_flags : "updated_by"

  plans {
    text id PK
    int price_cents
    int price_yearly_cents
    jsonb limits
    int trial_days
    bool active
  }
  plan_features {
    text key PK
  }
  plan_addons {
    text id PK
    int price_cents
    jsonb limits_delta
  }
  subscriptions {
    uuid id PK
    uuid workspace_id FK
    text plan_id FK
    text status
    text billing_cycle
    text coupon_code
    timestamptz trial_ends_at
  }
  subscription_addons {
    uuid subscription_id PK, FK
    text addon_id PK, FK
    int quantity
  }
  coupons {
    text code PK
    int percent_off
    int amount_off_cents
    int max_redemptions
  }
  billing_events {
    uuid id PK
    text provider
    text provider_event_id
    uuid workspace_id FK
    jsonb payload
  }
  provider_cost_rates {
    bigint id PK
    int usd_brl_cents
    numeric per_whatsapp_message_cents
    numeric min_margin_pct
    uuid created_by FK
  }
  ai_model_routes {
    bigint id PK
    text agent
    text task_kind
    text model
    numeric input_price_per_mtok
  }
  agent_prompt_versions {
    bigint id PK
    text agent
    int version
    bool active
  }
  feature_flags {
    text key PK
    bool enabled
    jsonb rules
    uuid updated_by FK
  }
  system_jobs {
    uuid id PK
    text kind
    text status
    int attempts
    text dedupe_key
  }
  rate_limits {
    text bucket PK
    timestamptz window_start PK
    int count
  }
  idempotency_keys {
    bigint id PK
    uuid user_id FK
    text scope
    text key
    text request_hash
    timestamptz expires_at
  }
```

| Tabela | Migration | RLS (resumo) | Teste de isolamento em `tests/db/` |
|---|---|---|---|
| `plans` | `…02`, `20261127000005_saas_plans` | `anon`/autenticado leem públicos; sem escrita do cliente | Sim (`saas-plans.test.ts`, `rls.test.ts`) |
| `plan_features`, `plan_addons` | `20261127000005` | leitura pública; sem escrita | Parcial (`saas-plans.test.ts` para add-ons; `plan_features` **sem teste**) |
| `subscriptions`, `subscription_addons` | `…02`, `20261127000005` | leitura de membro; escrita server-only | Sim (`saas-plans.test.ts`, `rls.test.ts`) |
| `coupons` | `20261127000005` | server-only | Sim (`saas-plans.test.ts`) |
| `billing_events` | `…02` | server-only | **Não** |
| `provider_cost_rates` | `20261130000002_provider_costs` | server-only | Sim (`cost-report.test.ts`) |
| `ai_model_routes` | `20261130000001` | server-only | **Não** em `tests/db/` (só `tests/ai/plans-routing.test.ts`) |
| `agent_prompt_versions` | `20261130000003_admin_flags_prompts` | server-only | Sim (`admin-control.test.ts`) |
| `feature_flags` | `…02`, `20261130000003` | leitura de todo autenticado; sem escrita | Parcial (`admin-control.test.ts` testa efeito, não escrita negada) |
| `system_jobs` | `…04` | server-only | Sim (`rls.test.ts`) |
| `rate_limits` | `…04` | server-only (função `rate_limit_hit` só `service_role`) | **Não** |
| `idempotency_keys` | `20261127000006_idempotency_keys` | server-only | Sim (`idempotency.test.ts`) |

---

## Observações de modelagem encontradas

- Colunas com cara de FK **sem constraint**: `audit_logs.actor_id`, `ai_usage.plan_id`, `transactions.installment_group_id`,
  `reminders.related_id` (polimórfica), `channel_link_attempts` (sem vínculo com usuário).
- `on delete cascade` a partir de `auth.users` em colunas de **autoria** de dados do workspace compartilhado:
  `crm_accounts.created_by`, `crm_opportunities.created_by`, `crm_proposals.created_by`, `biz_titles.created_by`,
  `biz_title_payments.created_by`, `shopping_items.added_by`, `trip_itinerary_items.created_by`,
  `trip_checklist_items.created_by`, `trip_expenses.linked_by`, `task_comments.author_id`, `shared_expenses.created_by`.
  A exclusão de conta de um membro apaga esses registros do workspace da equipe/família (ver lacunas em [`LGPD.md`](LGPD.md)).
- `workspaces.ai_retention_days` e `documents.retention_until` existem no schema, mas nenhum código em `src/` os lê.
