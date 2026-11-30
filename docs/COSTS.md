# Custos por cliente, margem e roteamento de modelo

> **Estimativa gerencial — não é contabilidade.** Todos os valores numéricos citados abaixo foram copiados de migrations ou do
> código. Eles são **estimativas — confirmar com o provedor** (faturas reais de Google/Gemini, Meta, Pluggy, Supabase, Vercel,
> gateway de pagamento). Nenhum preço foi inventado neste documento.

Tarefas relacionadas: SAAS-03 (custos de provedores e margem), AI-07 (roteamento de modelo e custo por agente), SAAS-01 (planos).

## 1. Visão geral do cálculo

```mermaid
flowchart LR
  AU[(ai_usage.estimated_cost_usd)] --> MU[monthlyUsage]
  EM[(email_messages)] --> MU
  MS[(messages c/ provider WhatsApp)] --> MU
  BC[(bank_connections ativas)] --> MU
  DO[(documents.size_bytes)] --> MU
  SUB[(subscriptions + plans)] -->|receita| MU
  MU --> UE[unitEconomics]
  PCR[(provider_cost_rates — versão mais recente)] --> UE
  UE --> AL[costAlerts] & BP[byPlan]
  AL & BP --> SA[/super-admin/custos/]
```

| Etapa | Arquivo | O que faz |
|---|---|---|
| Custo de cada chamada de IA | `src/server/ai/routing.ts` → `costUsd()` | `(tokens_entrada × preço_entrada + tokens_saída × preço_saída) / 1.000.000`, em US$ |
| Registro do uso de IA | `src/server/ai/orchestrator.ts` (insert em `ai_usage`) | Grava modelo, tokens, `estimated_cost_usd`, latência, `agent`, `task_kind`, `plan_id` |
| Uso mensal por workspace | `src/server/billing/cost-report.ts` → `monthlyUsage()` | Agrega contagens do mês corrente (só números, nenhum conteúdo de cliente) |
| Taxas vigentes | `src/server/billing/cost-report.ts` → `currentRates()` | Lê a linha mais recente (`order by id desc limit 1`) de `provider_cost_rates` |
| Custo e margem | `src/server/billing/economics.ts` → `unitEconomics()` | Função pura e determinística, valores em centavos de real |
| Alertas | `src/server/billing/economics.ts` → `costAlerts()` | Margem negativa, margem abaixo do mínimo, IA dominante |
| Agregado por plano | `src/server/billing/economics.ts` → `byPlan()` | Soma receita/custo por `plan_id` e margem ponderada |
| Tela | `src/app/super-admin/custos/page.tsx` | Totais do mês, tabela por plano, clientes em alerta, formulário de taxas |

## 2. Fórmula do custo por cliente (workspace/mês)

Implementada em `unitEconomics()` (`src/server/billing/economics.ts`). Cada parcela é arredondada com `Math.round` para centavos.

| Parcela (`breakdown`) | Fórmula | Origem da quantidade (`monthlyUsage`) |
|---|---|---|
| `ai` | `aiCostUsd × usd_brl_cents` | `sum(ai_usage.estimated_cost_usd)` do mês corrente |
| `email` | `emails × per_email_cents` | `count(email_messages)` do mês corrente com o `workspace_id` |
| `whatsapp` | `mensagens × per_whatsapp_message_cents` | `count(messages)` do mês com `provider in ('whatsapp','evolution','whaileys','meta')` (ver lacuna L1) |
| `banking` | `conexões × per_bank_connection_month_cents` | `count(bank_connections)` com `revoked_at is null` |
| `storage` | `(storageMb / 1024) × per_gb_storage_month_cents` | `sum(documents.size_bytes)` não excluídos ÷ 1.048.576 |
| `fixed` | `fixed_per_workspace_month_cents` | Constante por workspace (hospedagem, banco, monitoramento rateados) |
| `payment` | se receita > 0: `receita × payment_fee_pct / 100 + payment_fee_fixed_cents`; senão 0 | Receita do workspace |

- **Custo total** = soma das parcelas.
- **Margem (centavos)** = `receita − custo`.
- **Margem %** = `round((margem / receita) × 1000) / 10` (uma casa decimal); `null` quando a receita é 0 (trial/cortesia).
- Taxas negativas, ausentes ou não finitas lançam `Taxa de custo inválida: <campo>.` (`assertRates`).

### Receita reconhecida

Calculada em SQL dentro de `monthlyUsage()`:

- Assinatura com `status = 'active'`: `plans.price_cents` (mensal) ou, se `billing_cycle = 'yearly'`,
  `round(coalesce(price_yearly_cents, price_cents × 12) / 12)`.
- `trialing`, `past_due` e `cancelled`: receita **0** (o custo continua sendo contado).
- Cupons (`coupons`, `subscriptions.coupon_code`) e add-ons (`subscription_addons`) **não** entram na receita (ver lacuna L3).

### Alertas (`costAlerts`)

| Código | Condição | Mensagem exibida |
|---|---|---|
| `negative_margin` | receita > 0 e margem < 0 | "Custo acima da receita deste cliente." |
| `low_margin` | margem % < `min_margin_pct` (só se não for negativa) | "Margem X% abaixo do mínimo de Y%." |
| `ai_dominant` | `ai / custo total × 100 > max_ai_share_pct` | "IA representa mais de Y% do custo." |

`ai_dominant` também dispara para workspaces em trial (receita 0), o que é intencional para detectar abuso de IA em teste.

## 3. Tabela `provider_cost_rates`

Migration `supabase/migrations/20261130000002_provider_costs.sql`. Cada salvamento cria **uma nova linha** (histórico preservado);
o cálculo usa sempre a de maior `id`. RLS ligada e `revoke all ... from authenticated, anon` — só o service role (Super Admin) lê/grava.
Teste: `tests/db/cost-report.test.ts` ("configuração de custos é inacessível ao cliente").

| Coluna | Tipo | Valor inicial na migration | Situação |
|---|---|---|---|
| `usd_brl_cents` | `int > 0` | `550` (US$ 1 = R$ 5,50) | Estimativa — confirmar cotação vigente |
| `per_email_cents` | `numeric(10,4)` | `0.5` (R$ 0,005 por e-mail) | Estimativa — confirmar com a fatura Resend/Brevo |
| `per_whatsapp_message_cents` | `numeric(10,4)` | `0` | **Sem valor**: depende do contrato (Cloud API cobra por conversa; Evolution/Whaileys são infra própria) |
| `per_bank_connection_month_cents` | `numeric(10,2)` | `0` | **Sem valor**: depende do contrato Pluggy (BLK-05) |
| `per_gb_storage_month_cents` | `numeric(10,2)` | `12` (R$ 0,12 por GB/mês) | Estimativa — confirmar com o plano Supabase |
| `fixed_per_workspace_month_cents` | `numeric(10,2)` | `0` | **Sem valor**: definir rateio de Vercel/Supabase/monitoramento |
| `payment_fee_pct` | `numeric(5,2)` | `0` | **Sem valor**: gateway não contratado (BLK-06) |
| `payment_fee_fixed_cents` | `numeric(10,2)` | `0` | **Sem valor**: gateway não contratado (BLK-06) |
| `min_margin_pct` | `numeric(5,2)` | `40` (padrão da coluna) | Política interna — definir pelo proprietário |
| `max_ai_share_pct` | `numeric(5,2)` | `60` (padrão da coluna) | Política interna — definir pelo proprietário |
| `note` | `text` | "Estimativa inicial: confirmar com faturas reais (WhatsApp e Open Finance dependem do contrato)." | — |

Os valores usados nos testes (`tests/unit/unit-economics.test.ts`: 550, 1, 5, 300, 12, 100, 2,99 %, 49;
`tests/db/cost-report.test.ts`: 500, 1, 5, 300, 12, 100, 3 %, 50) são **fixtures de teste**, não preços reais.

## 4. Custo de IA e roteamento de modelo

### Preço por milhão de tokens (`costUsd`, `src/server/ai/routing.ts`)

Precedência do preço usado em cada chamada:

1. `ai_model_routes.input_price_per_mtok` / `output_price_per_mtok` da rota escolhida (se preenchidos);
2. variáveis de ambiente `GEMINI_PRICE_INPUT_PER_MTOK` / `GEMINI_PRICE_OUTPUT_PER_MTOK`;
3. padrão no código: **US$ 0,30** (entrada) e **US$ 2,50** (saída) por milhão de tokens — estimativa — confirmar com a tabela vigente do Google.

### Escolha do modelo (`pickRoute`, `resolveModel`)

- Tabela `ai_model_routes` (migration `20261130000001_ai_plans_routing.sql`): `agent` (`*` ou chave do agente em `src/server/ai/agents.ts`),
  `task_kind` (`*`, `chat`, `multimodal`, `copilot`, `extraction`, `summary`), `model`, preços opcionais, `active`. Só service role.
- Precedência: (agente, tarefa) › (agente, `*`) › (`*`, tarefa) › (`*`, `*`) › modelo padrão do ambiente.
- Modelo padrão: `GEMINI_MODEL` ou `gemini-flash-latest` (`src/server/ai/model.ts`). Extração de comprovantes:
  `GEMINI_EXTRACTION_MODEL` › `GEMINI_MODEL` › `gemini-flash-latest` (`src/server/ai/extraction.ts`).
- Roteamento só é aplicado com a flag `ai.model_routing` ligada (`src/server/ai/orchestrator.ts`; flag criada em `20261130000003_admin_flags_prompts.sql`).
- Hoje o orquestrador usa apenas `task_kind` `chat` ou `multimodal`; `copilot`, `extraction` e `summary` existem no schema mas não passam por `pickRoute` (lacuna L4).
- Testes: `tests/ai/plans-routing.test.ts` (precedência de rota, custo pelo preço da rota, orquestrador grava `ai_usage` com agente/tarefa, rotas inacessíveis ao cliente).

### Limites e teto global

`checkLimits()` em `src/server/ai/orchestrator.ts`, antes de cada chamada ao modelo:

- Limites do plano (`plans.limits`): `ai_messages_month` (contagem de linhas em `ai_usage` no mês) e `ai_tokens_month` (soma de tokens).
- Teto global da plataforma: soma de `estimated_cost_usd` do mês ≥ `GEMINI_MAX_MONTHLY_USD` (padrão no código: **50**) ⇒ assistente
  responde "Assistente temporariamente indisponível (limite de custo da plataforma)". Ajuste descrito em `docs/RUNBOOK.md`.

Limites por plano gravados nas migrations (`20261119000006_storage_and_reference_data.sql`, `20261127000005_saas_plans.sql`), editáveis em `/super-admin/planos`:

| Plano (`id`) | `price_cents` inicial | `ai_messages_month` | `ai_tokens_month` | `storage_mb` | `whatsapp_messages_month` | `bank_connections` |
|---|---|---|---|---|---|---|
| `essential` | 2990 | 300 | 600000 | 200 | 0 | 0 |
| `premium` | 5990 | 1500 | 3000000 | 2048 | 1000 | 5 |
| `family` | 8990 | 4000 | 8000000 | 8192 | 3000 | 10 |
| `business` | 11990 | 5000 | 10000000 | 10240 | 5000 | 10 |
| `executive` (inativo, fora de venda) | 11990 | 5000 | 10000000 | 10240 | 5000 | 5 |

Preços de plano são "valores comerciais SUJEITOS A CONFIRMAÇÃO" (comentário da migration) e nunca fixados no código (`src/server/billing/plans.ts`).

## 5. Onde editar no Super Admin

Todas as páginas exigem `requirePlatformAdmin()` e registram `admin.view` (`auditAdminView`).

| O quê | Tela | Ação de servidor | Auditoria |
|---|---|---|---|
| Taxas dos provedores, margem mínima, limite de participação da IA | `/super-admin/custos` → "Custos dos provedores" (`src/components/admin/cost-rates-form.tsx`) | `saveCostRatesAction` (`src/app/super-admin/custos/actions.ts`) — valores digitados em **reais** e convertidos para centavos (2 casas); cotação em reais por US$ 1 | `admin.cost_rates.saved` em `audit_logs` com os valores enviados |
| Rotas de modelo e preço por milhão de tokens | `/super-admin/ia` → "Roteamento de modelo" (`src/components/admin/route-form.tsx`) | `saveRouteAction` (`src/app/super-admin/ia/actions.ts`) — upsert por (`agent`, `task_kind`); preço vazio = usa o padrão | `admin.ai_route.saved` |
| Custo de IA por agente/modelo (30 dias) | `/super-admin/ia` → tabela "Custo de IA por agente" (`aiCostByAgent` em `src/server/admin/queries.ts`) | somente leitura | `admin.view` |
| Preços e limites de planos, cupons | `/super-admin/planos` (`savePlan`, `saveCoupon` em `src/server/billing/plans.ts`) | — | `admin.plan.created/updated`, `admin.coupon.saved` |
| Liga/desliga roteamento | `/super-admin/configuracoes` (flag `ai.model_routing`) | `src/server/admin/control.ts` | registrado em `feature_flags.updated_by/updated_at` |
| Teto global e preços padrão | Variáveis de ambiente na Vercel (`GEMINI_MAX_MONTHLY_USD`, `GEMINI_PRICE_*_PER_MTOK`) | — | — (fora do banco) |

## 6. Testes

- `tests/unit/unit-economics.test.ts` (5): soma por provedor, trial sem taxa de pagamento e margem nula, arredondamento determinístico, alertas, taxas inválidas.
- `tests/db/cost-report.test.ts` (3): versão vigente das taxas, receita/custo por plano, alerta de IA dominante, tabela sem acesso do cliente.
- `tests/ai/plans-routing.test.ts`: custo pelo preço da rota e gravação em `ai_usage`.

## 7. Lacunas conhecidas (código atual)

| ID | Lacuna | Onde |
|---|---|---|
| L1 | A contagem de WhatsApp filtra `provider in ('whatsapp','evolution','whaileys','meta')`, mas os provedores gravam `evolution`, `meta_cloud` e `baileys_whaileys` (`src/server/messaging/types.ts`). Mensagens Meta e Whaileys **não são contadas**; respostas enviadas (assistente/atendente humano, `provider` nulo) e notificações WhatsApp (`notification_deliveries`) também não. | `src/server/billing/cost-report.ts` |
| L2 | Extração de comprovantes (`/api/documents/[id]/extract`) e sugestões do modo copiloto chamam o Gemini sem gravar `ai_usage`: o custo não entra no relatório e não conta para `GEMINI_MAX_MONTHLY_USD` nem para os limites do plano. | `src/app/api/documents/[id]/extract/route.ts`, `src/server/ai/orchestrator.ts` (modo copiloto) |
| L3 | Receita ignora desconto de cupom e add-ons. | `src/server/billing/cost-report.ts` |
| L4 | `task_kind` `copilot`, `extraction` e `summary` aceitos em `ai_model_routes`, mas nenhum código os usa em `pickRoute`. | `src/server/ai/routing.ts`, `src/server/ai/extraction.ts` |
| L5 | Taxas de WhatsApp, Open Finance, fixo por workspace e gateway estão em **0** na migration: margens exibidas ficam otimistas até serem preenchidas. | `supabase/migrations/20261130000002_provider_costs.sql` |
| L6 | Conexões de sandbox (`bank_connections.is_sandbox = true`) entram na contagem de custo bancário. | `src/server/billing/cost-report.ts` |
| L7 | `env.geminiModel()` (padrão `gemini-2.5-flash`) e `env.geminiMaxMonthlyUsd()` em `src/lib/env.ts` não são usados; o código lê `process.env` direto com padrão `gemini-flash-latest`. Dois padrões diferentes para o mesmo modelo. | `src/lib/env.ts`, `src/server/ai/model.ts` |
