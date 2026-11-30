# Manual do administrador — GEMA AI

Para operadores da plataforma (Código Base). Cobre o **Super Admin** (`/super-admin`) e a **operação** (cron, fila, dead-letter). Diagnóstico rápido de incidentes: `docs/RUNBOOK.md`.

## 1. Acesso ao Super Admin

### Quem é super admin

O acesso depende **somente** de uma linha na tabela `platform_admins` (`supabase/migrations/20261119000002_identity_tenancy.sql`):

| Coluna | Valor |
|---|---|
| `user_id` | `auth.users.id` da conta (PK, `on delete cascade`) |
| `role` | `super_admin` (padrão) ou `support` |

- `src/server/session.ts` → `getSession()` marca `isPlatformAdmin` se existe linha para o usuário (qualquer `role`). `requirePlatformAdmin()` redireciona para `/app` quem não tem linha.
- A tabela é **server-only** (RLS ligada, sem grants a `anon`/`authenticated` — `supabase/migrations/20261119000005_rls.sql`): ninguém se promove pelo app.
- **Não existe tela nem script para conceder acesso.** Faça manualmente, pelo SQL Editor do Supabase (service role), depois que a pessoa criar conta:

```sql
insert into public.platform_admins (user_id, role)
select id, 'super_admin' from auth.users where email = '<email-do-operador>';
```

Para revogar: `delete from public.platform_admins where user_id = '<uuid>';`. Registre a mudança fora do sistema (não há auditoria automática dessa inserção).

> Observação: hoje o papel `support` tem o **mesmo** acesso às telas do Super Admin que `super_admin` — o código não diferencia os dois na navegação.

### Entrar

Com a conta autorizada, o ícone de escudo aparece no topo do painel (`src/app/app/layout.tsx`) e leva a `/super-admin`. **Voltar ao painel** retorna a `/app`.

### Regras que valem em todas as telas

- Mostram **apenas metadados agregados** — nunca mensagens, finanças, contatos ou documentos de clientes.
- **Cada abertura de página é auditada** (`admin.view` em `audit_logs`, via `auditAdminView` em `src/server/admin/queries.ts`).
- Leituras via `db.asService`; o Super Admin **não** tem bypass da RLS de cliente.

## 2. Telas do Super Admin

### Visão geral (`/super-admin`)

Indicadores: Usuários, Workspaces, Assinaturas ativas, Em teste, Pagamento pendente, MRR (assinaturas ativas), Custo Gemini estimado (mês, US$), Chamadas de IA (mês), E-mails (mês), **Jobs com falha**, **Webhooks rejeitados (24 h)** e **Notificações em dead-letter**. Valores acima de zero nos três últimos aparecem em destaque.

### Clientes (`/super-admin/clientes`)

Tabela por workspace: nome, tipo, e-mail do titular, plano, status, membros, chamadas de IA no mês, storage (MB) e data de criação. Somente leitura.

### Planos e cupons (`/super-admin/planos`)

- Tabela de planos: mensal, anual, dias de teste, assinaturas (ativas, em teste e pendentes) e estado (ativo/público).
- **Editar <plano>** / **Novo plano** (`src/components/admin/plan-forms.tsx`): identificador, nome, descrição, preço mensal e anual (R$), dias de teste, ordem, **Ativo (pode ser contratado)**, **Visível na página de planos**, **Destacar**, **Tipos de workspace**, **Recursos liberados** e **Limites**. Botão **Salvar alterações** / **Criar plano**.
- **Cupons**: código, desconto (**Percentual (%)** ou **Valor fixo (R$)**), duração (meses), usos máximos, válido até, planos (nenhum marcado = todos), ciclos, ativo → **Salvar cupom**. Validados no servidor (validade, usos, plano e ciclo).
- Preços, limites e recursos são lidos do banco e aplicados no servidor; toda alteração fica na auditoria com valores antes/depois (`src/server/billing/plans.ts`).
- **Alterar preço não reajusta cobranças já emitidas**, e descontos só são cobrados quando houver provedor de pagamento (BLK-06).

### Integrações (`/super-admin/integracoes`)

Cada integração com estado de configuração, **variáveis ausentes** (só nomes) e observação (`integrationConfig()` em `src/lib/env.ts`). "Configurado" significa que as variáveis existem, não que a integração está homologada.

### Canais (`/super-admin/canais`)

Saúde de **WhatsApp Cloud API (Meta)**, **Evolution API (host externo)** e **Whaileys (botões e listas)** consultada ao vivo (`health()` dos adaptadores em `src/server/messaging/`), e contagem de vínculos por provedor/status. O QR code de pareamento **não** é exibido nem guardado aqui: é feito no host persistente (`docs/EVOLUTION_DOCKER.md`, `docs/WHATSAPP_PROVIDERS.md`).

### E-mails (`/super-admin/emails`)

Provedor primário (`EMAIL_PRIMARY_PROVIDER`) e contagem de mensagens por provedor/status nos últimos 30 dias. O fallback só é usado quando o primário recusa comprovadamente; resultado **ambíguo não gera reenvio** — confira no painel do provedor antes de qualquer reenvio manual.

### Automações (`/super-admin/automacoes`)

Execuções dos últimos 30 dias por modelo e status (`automation_runs`).

### IA (`/super-admin/ia`)

- **Custo de IA por agente (30 dias)**: agente, modelo, chamadas, falhas, tokens de entrada/saída, custo estimado (US$) e latência média.
- **Roteamento de modelo** (`ai_model_routes`): precedência **agente + tarefa › agente › tarefa › padrão**; sem rota, usa `GEMINI_MODEL`. Formulário (`src/components/admin/route-form.tsx`): agente (ou todos), tarefa (Todas, Conversa, Imagem/áudio/PDF, Copiloto, Extração, Resumo), modelo, **US$ / 1M tokens de entrada/saída** (vazio = preço padrão do ambiente) e **Ativa** → **Salvar rota**. Cada gravação é auditada (`admin.ai_route.saved`). Código: `src/app/super-admin/ia/actions.ts`, `src/server/ai/routing.ts`.
- O roteamento só é aplicado com a flag `ai.model_routing` ligada (`src/server/ai/orchestrator.ts`).

### Custos e margem (`/super-admin/custos`)

- Cartões: **Receita do mês**, **Custo estimado**, **Margem estimada**.
- **Por plano (mês corrente)**: workspaces, receita, custo, margem e margem %. Receita só de assinaturas ativas (anual rateado); trials entram com receita zero.
- **Clientes em alerta**: só identificador (8 caracteres) e agregados, maior componente de custo e alertas (margem negativa, margem abaixo da mínima, IA acima do limite).
- **Custos dos provedores** (`src/components/admin/cost-rates-form.tsx`): cotação US$ → R$, R$ por e-mail, R$ por mensagem WhatsApp, R$ por conexão bancária/mês, R$ por GB armazenado/mês, R$ fixo por workspace/mês, taxa do gateway (%), taxa fixa por cobrança (R$), margem mínima (%), alerta de IA acima de (% do custo) e observação → **Salvar nova versão**.
- Cada salvamento cria **uma nova linha** em `provider_cost_rates` (histórico preservado) e grava `admin.cost_rates.saved` em `audit_logs` (`src/app/super-admin/custos/actions.ts`). **Todas as taxas são estimativas**: confirme com as faturas reais. Detalhes do cálculo: `docs/COSTS.md` (`src/server/billing/economics.ts`, `src/server/billing/cost-report.ts`).
- Sem nenhuma versão de taxas, a tela mostra "Custos não configurados".

### Monitoramento (`/super-admin/monitoramento`)

- **Saúde do sistema** (`systemHealth` em `src/server/admin/control.ts`), medida no próprio banco — integrações externas não são chamadas:

| Item | Mostra | Fica "atenção" quando |
|---|---|---|
| Banco de dados | tempo de resposta | "fora do ar" se a consulta falhar |
| Fila de jobs | em dead-letter · travados (>15 min em `running`) · atrasados (>10 min) | há travados ou mais de 20 atrasados |
| Notificações | mortas · atrasadas | mais de 50 atrasadas |
| Webhooks (24 h) | assinatura inválida · falha de processamento | mais de 10 falhas |
| IA (última hora) | chamadas · % de falha | falha acima de 20% |

- Lista de integrações configuradas/não configuradas e **Webhooks (7 dias)**: recebidos, assinatura inválida, falhas e último recebimento por provedor.

### Auditoria (`/super-admin/auditoria`)

Últimos 150 eventos de `audit_logs`: quando, tipo de ator (`user`, `system`, `ai`, `admin`, `support`, `webhook`), ação, recurso e workspace (8 caracteres). Somente leitura, sem filtro nem paginação.

### Financeiro (`/super-admin/financeiro`)

Eventos de cobrança recebidos (`billing_events`): quando, provedor, evento, processado e erro. Sem provedor ativo: "Billing: Não configurado" — nenhuma cobrança real é processada (BLK-06).

### Configurações (`/super-admin/configuracoes`)

**Feature flags** — botão **Ligar/Desligar** por chave; vale em até 30 segundos em todas as instâncias (cache em memória de 30 s em `src/server/admin/control.ts`) e fica na auditoria. Flags com efeito real no código hoje:

| Flag | Efeito quando desligada | Onde |
|---|---|---|
| `signup.open` | Cadastro recusado: "Novos cadastros estão temporariamente fechados." | `src/app/(auth)/actions.ts` |
| `ai.model_routing` | Ignora `ai_model_routes`; usa o modelo padrão | `src/server/ai/orchestrator.ts` |
| `ai.plans` | Pedidos com várias ações não viram plano rastreável | `src/server/ai/orchestrator.ts` |
| `public.booking` | Agenda pública não aceita novas reservas | `src/server/services/booking.ts` |

As demais flags semeadas (`integration.*`, `feature.audio`, `feature.document_extraction`, `feature.push`) aparecem na tela, **mas nenhum código as consulta**: ligá-las ou desligá-las não muda o comportamento.

**Orientação dos agentes (versionada)** (`src/components/admin/prompt-form.tsx`): escolha o agente, escreva a **orientação adicional** e clique em **Publicar nova versão**. Cada publicação cria uma versão em `agent_prompt_versions`; só uma fica ativa por agente; versões antigas podem ser **Reativadas**. A orientação é acrescentada **depois** das regras fixas de segurança e nunca as substitui; a versão usada fica registrada em cada resposta. O orquestrador não aparece na lista.

**Chamados de suporte**: data, assunto, status e "acesso a dados autorizado até" (ou "Não autorizado"). Os chamados são abertos pelo usuário em `/app/ajuda` (com autorização opcional de 72 h).

> **Não há tela dedicada de chamados.** A tabela acima é só leitura: não é possível responder, mudar status nem conceder acesso por ela. A concessão de acesso temporário existe apenas como função de serviço — `grantSupportAccess` e `supportReadConversations` em `src/server/services/inbox.ts` (exigem chamado com autorização válida, justificativa de 10+ caracteres, no máximo 2 h por padrão, sempre auditado) — sem rota ou tela que as chame.

## 3. Operação

### Cron: `/api/automations/dispatch`

- Agendado em `vercel.json` a cada **5 minutos** (`*/5 * * * *`). No plano Hobby da Vercel só há cron diário: use Pro ou `pg_cron` + `pg_net` do Supabase (`docs/VERCEL_DEPLOY.md`).
- Autenticação: cabeçalho `Authorization: Bearer <CRON_SECRET>`, comparado em tempo constante. Sem `CRON_SECRET` ⇒ **503**; segredo errado ⇒ **401**. Aceita `GET` e `POST`.
- Ordem de execução (`src/app/api/automations/dispatch/route.ts`), tudo idempotente:
  1. Lembretes vencidos (`dispatchDueReminders`).
  2. Automações vencidas (`runDueAutomations`, `src/server/automations/engine.ts`).
  3. Enfileira `open_finance.schedule` (um por dia, `dedupe_key = of:schedule:<data>`).
  4. No dia 1 (UTC), enfileira `patrimony.snapshot` (um por mês).
  5. Processa a fila `system_jobs` (até 20 jobs por execução).
  6. Entrega o outbox de notificações (até 50 por execução).
  7. Remove `idempotency_keys` expiradas.
- A resposta JSON traz contadores de cada etapa (`reminders`, `automations`, `jobs`, `outbox`, `idempotencyPurged`). Para testar manualmente:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<domínio>/api/automations/dispatch
```

### Fila `system_jobs`

Implementação: `src/server/jobs/queue.ts`; handlers: `src/server/jobs/handlers.ts`; tabela em `supabase/migrations/20261119000004_platform_ops.sql`.

| Aspecto | Comportamento |
|---|---|
| Enfileirar | `enqueue(q, kind, payload, { dedupeKey, runAfter, maxAttempts })`; `dedupe_key` único — repetir não duplica. |
| Reserva | `for update skip locked`, ordenado por `run_after`; status vira `running` e `attempts + 1`. |
| Lock expirado | Jobs em `running` há mais de 15 min voltam para `failed` ("lock expirado (worker interrompido)"). |
| Retry | Backoff exponencial: `min(30 × 2^(tentativa−1), 3600)` segundos. |
| Dead-letter | Ao atingir `max_attempts` (padrão 5): status `dead`, com `last_error` (até 500 caracteres). |
| Tipo sem handler | Conta como falha e segue o mesmo ciclo até `dead`. |

Handlers registrados:

| `kind` | O que faz |
|---|---|
| `whatsapp.inbound` | Processa mensagem de WhatsApp já verificada no webhook (Meta, Evolution ou Whaileys). Falha se o canal não estiver configurado. |
| `open_finance.sync` | Sincroniza uma conexão bancária; se importou transações, enfileira `finance.recurring.refresh`. |
| `open_finance.schedule` | Enfileira sync das conexões ativas sem atualização há mais de 20 h (até 500). |
| `patrimony.snapshot` | Fotografia mensal do patrimônio para quem usa o módulo (roda com `db.asUser` de cada titular). |
| `finance.recurring.refresh` | Reanalisa recorrências de um titular. |

### Dead-letter e reprocessamento

Onde ver: **Super Admin → Visão geral** (Jobs com falha, Notificações em dead-letter) e **Monitoramento** (Fila de jobs, Notificações).

| Origem | Tabela / status | Tentativas e backoff | Como reprocessar |
|---|---|---|---|
| Jobs | `system_jobs.status = 'dead'` | 5 (padrão), 30 s → 1 h | Função `requeueDead(q, id)` em `src/server/jobs/queue.ts` (volta para `pending`, zera tentativas). **Não há tela nem rota que a chame**; use SQL: `update system_jobs set status = 'pending', attempts = 0, run_after = now(), last_error = null where id = '<id>' and status = 'dead';` |
| Notificações | `notification_outbox.status = 'dead'` | `MAX_ATTEMPTS = 5`, `min(60 × 2^tentativa, 6 h)` (`src/server/notifications/dispatcher.ts`) | `update notification_outbox set status = 'pending', next_attempt_at = now() where id = '<id>';` (dedupe por canal evita reenvio em canal já aceito). Horário de silêncio adia WhatsApp/push sem contar como falha. |
| Automações | `automation_runs.status = 'dead'` | Mesmo `MAX_ATTEMPTS` e backoff do outbox | `update automation_rules set next_run_at = now() where id = '<id>';` (ocorrência já executada não repete) — `docs/RUNBOOK.md`. |

Antes de reprocessar, leia `last_error` e corrija a causa (credencial ausente, segredo divergente, provedor fora do ar).

### Outras verificações

- `GET /api/health`: banco com erro ⇒ 503.
- Teto de custo de IA: `GEMINI_MAX_MONTHLY_USD` (padrão 50 no código, `src/lib/env.ts`) funciona como circuit breaker; acima dele o assistente responde "indisponível (limite de custo)".
- Incidentes de segurança e rotação de segredos: `docs/RUNBOOK.md`.

## 4. Lacunas conhecidas (operação)

- Sem tela/script para gerenciar `platform_admins`, e sem diferença de permissões entre `super_admin` e `support`.
- Sem tela de chamados (responder, mudar status, conceder acesso); `grantSupportAccess`/`supportReadConversations` não têm chamador.
- Sem ação de reprocessar dead-letter no Super Admin (`requeueDead` sem chamador).
- Flags `integration.*`, `feature.audio`, `feature.document_extraction` e `feature.push` não têm efeito no código.
- Auditoria sem filtro/paginação (150 últimos eventos).
- Sem `error.tsx` em `src/app/super-admin/`: um erro de consulta cai no erro padrão do Next.js.
