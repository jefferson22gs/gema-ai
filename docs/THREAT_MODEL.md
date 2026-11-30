# Modelo de ameaças (STRIDE)

Levantado a partir do código em 29/11/2026 (F0-04). Cada linha cita a mitigação **existente** (arquivo) e o teste que a cobre
(`tests/…`). Onde não há mitigação ou teste, isso está dito explicitamente. Complementa `docs/RLS_AND_SECURITY.md` e `docs/API.md`.

Legenda STRIDE: **S** falsificação de identidade · **T** adulteração · **R** repúdio · **I** divulgação de informação · **D** negação de serviço · **E** elevação de privilégio.
Risco residual: **Baixo** / **Médio** / **Alto** (qualitativo, considerando o estado atual — sem ambiente de produção, BLK-01/02).

## Fronteiras de confiança

```mermaid
flowchart LR
  subgraph Internet
    U[Navegador do usuário]
    V[Visitante anônimo<br/>/agendar]
    P[Provedores: Meta, Evolution, Whaileys,<br/>Pluggy, billing, Resend, Brevo]
    G[Google OAuth]
    CR[Vercel Cron]
  end
  subgraph App[Next.js na Vercel]
    RH[Route Handlers / Server Actions]
    AI[Orquestrador IA + executor]
  end
  DB[(Postgres + RLS)]
  ST[(Storage privado)]
  GM[Gemini]
  U -->|sessão Supabase| RH
  V -->|role anon| RH
  P -->|assinatura/segredo| RH
  G -->|state + PKCE| RH
  CR -->|CRON_SECRET| RH
  RH -->|asUser: authenticated + claims| DB
  RH -->|asService: só webhooks/jobs/admin| DB
  RH --> ST
  AI -->|só propõe tool+args| GM
```

---

## 1. Webhooks WhatsApp (Meta Cloud API, Evolution, Whaileys)

Rotas: `src/app/api/webhooks/{meta,evolution,whaileys}/route.ts` → `src/server/messaging/webhook-route.ts` → `src/server/messaging/ingest.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | Requisição forjada fingindo ser o provedor | Meta: HMAC `X-Hub-Signature-256` (`src/server/webhooks/verify.ts` `verifyMetaSignature`). Evolution: `x-evo-secret` em tempo constante; `apikey` do corpo ignorado (`src/server/messaging/evolution.ts`). Whaileys: HMAC `<ts>.<corpo>` (`src/server/messaging/whaileys.ts` `verifyWhaileysSignature`). Sem segredo configurado → não verificado | `tests/integrations/whatsapp.test.ts` ("valida X-Hub-Signature-256…", "assinatura inválida é rejeitada…"), `tests/integrations/evolution.test.ts` ("sem header, segredo errado ou segredo vazio…"), `tests/integrations/whaileys.test.ts` ("corpo adulterado, segredo errado e timestamp de 6 min…") | Baixo. Evolution usa segredo compartilhado (não assina o corpo): vazamento do segredo permite forjar mensagens |
| S | Terceiro manda mensagem se passando pelo titular | Só números com `channel_accounts` verificados são atendidos; vínculo por código `GEMA-XXXX-XXXX` de uso único, com expiração e bloqueio após 5 falhas/h (`src/server/messaging/verification.ts`, `ingest.ts`) | `tests/integrations/whatsapp.test.ts` ("número não verificado não é processado…"), `tests/integrations/whatsapp-linking.test.ts` (força bruta, expiração, conflito, troca de número) | Médio: posse do número = identidade; SIM swap/clonagem não é detectável |
| T | Replay de webhook válido | Dedupe por `(provider, provider_event_id)` em `provider_webhook_events` (`src/server/webhooks/log.ts`) e por mensagem na fila (`dedupeKey wa:<provedor>:<id>`); Whaileys tem janela de 5 min | `tests/integrations/whatsapp.test.ts` ("reentrega do webhook não duplica…"), `tests/integrations/whaileys.test.ts` ("mesma key.id duas vezes…"), `tests/ai/assistant.test.ts` ("…não duplica quando o webhook chega duas vezes") | Baixo. Meta e Evolution não têm janela de tempo; dependem só da dedupe |
| T | Loop de respostas (bot respondendo a si mesmo) | `fromMe` ignorado no enfileiramento e no processamento (`ingest.ts`) | `whatsapp.test.ts`, `evolution.test.ts`, `whaileys.test.ts` ("fromMe é ignorado") | Baixo |
| R | Provedor/usuário nega o envio | Todo webhook (inclusive rejeitado) registrado em `provider_webhook_events`; rejeitado sem payload | `tests/integrations/whatsapp.test.ts`, `tests/integrations/whaileys.test.ts` ("registrado sem payload") | Baixo |
| I | Payload sensível persistido de webhook inválido | Payload só gravado quando a assinatura é válida (`log.ts`); válidos guardam apenas resumo (`count`, `types`) | idem acima | Baixo |
| I | Saldos expostos no WhatsApp (tela de terceiros/notificação) | `show_balances` por canal, desligado por padrão (`src/server/ai/executor.ts`) | `tests/integrations/whatsapp-linking.test.ts` ("saldos não aparecem no WhatsApp sem permissão…") | Baixo |
| D | Inundação de webhooks / payload gigante | Rate limit `wh:<provedor>:<ip>` 600/min; corpo ≤ 1 MB (Meta) / 12 MB (Evolution/Whaileys) (`webhook-route.ts`); processamento assíncrono em fila com retry/dead-letter (`src/server/jobs/queue.ts`) | `tests/integrations/queue.test.ts` (fila); **sem teste** do rate limit da rota | Médio: rate limit fail-open; limite por IP é fraco se o atacante distribui origens; 12 MB por requisição é alto |
| E | Mensagem do WhatsApp aciona ação sem consentimento | Mesmo executor do painel: risco ≥3 pede confirmação (botões ✅/Cancelar), risco 4 nunca executa | `tests/integrations/whatsapp.test.ts` ("confirmação por texto executa ação pendente"), `tests/integrations/whaileys.test.ts` (botões) | Baixo |

## 2. Webhook Pluggy (Open Finance)

Rota: `src/app/api/webhooks/pluggy/route.ts`; verificação em `src/server/open-finance/pluggy.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | Evento forjado | `X-Pluggy-Signature t=,v1=` HMAC-SHA256 com `timingSafeEqual`; sem `PLUGGY_WEBHOOK_SECRET` → recusa | `tests/integrations/open-finance.test.ts` ("webhook: assinatura válida, inválida, replay e ausente") | Baixo |
| T | Payload adulterado altera dados financeiros | Payload não é confiável: só dispara `open_finance.sync`, que relê o item na API Pluggy (`src/server/open-finance/sync.ts`) | `tests/integrations/open-finance.test.ts` ("sync inicial…", "reimportação não duplica…") | Baixo |
| T | Replay | Janela de 5 min + dedupe por `eventId` | idem | Baixo |
| E | Item de outro titular reatribuído via `/api/open-finance/items` | Servidor consulta o item e grava para o usuário da sessão; item já de outro titular não muda de dono | `tests/integrations/open-finance.test.ts` ("item de outro titular não é reatribuído", "isolamento: Bob não vê conexões…") | Baixo |
| D | Rajada de eventos | Dedupe de sync por conexão em janela de 2 min; corpo ≤ 200 KB | **sem teste** da rota; **sem rate limit** na rota | Médio |
| R | — | Registro em `provider_webhook_events` | `open-finance.test.ts` | Baixo |

## 3. Webhook de cobrança (billing)

Rota: `src/app/api/webhooks/billing/route.ts`; `src/server/billing/provider.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S/T | Evento falso libera plano pago | Sem provedor configurado tudo é recusado (`UnconfiguredBillingProvider`); com segredo: `x-gema-signature t=,v1=` HMAC com janela de 5 min (`verifyTimestampedHmac`) | `tests/integrations/whatsapp.test.ts` ("billing HMAC com timestamp"), `tests/unit/config-billing.test.ts` ("checkout sem provedor não simula cobrança") | Médio: adaptador de provedor real (Asaas) não existe (BLK-06); envelope genérico ainda não homologado |
| T | Replay duplica crédito | `billing_events` com `unique (provider, provider_event_id)` (`applyBillingEvent`) | `tests/unit/config-billing.test.ts` ("aplica pagamento uma única vez…") | Baixo |
| E | Evento aponta para `workspace_id` de outro cliente | Confiança total no corpo assinado (o `workspace_id` vem do evento) | **sem teste** específico | Médio: depende do sigilo de `BILLING_WEBHOOK_SECRET` |
| D | — | Corpo ≤ 1 MB | **sem rate limit**, sem teste da rota | Baixo |

## 4. Webhooks de e-mail (Resend, Brevo)

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | Status de entrega forjado | Resend: Svix com janela de 5 min (`verifySvixSignature`); Brevo: Bearer em tempo constante (`verifySharedSecret`) | `tests/integrations/whatsapp.test.ts` ("Svix (Resend): válida, inválida e replay…"); Brevo **sem teste** de verificação | Baixo (impacto limitado a status de e-mail) |
| T | Regressão de status (delivered → bounced) | `applyEmailWebhook` não regride status (`src/server/email/service.ts`) | `tests/integrations/email.test.ts` ("webhook de entrega atualiza status e não regride") | Baixo |
| T | Replay | Dedupe `svix-id` / `message-id:evento` | parcial (`email.test.ts`) | Baixo. Brevo sem janela de tempo |
| I | Conteúdo do usuário injetado em template de e-mail | Templates escapam conteúdo (`src/server/email/templates.ts`) | `tests/integrations/email.test.ts` ("template escapa conteúdo do usuário") | Baixo |

## 5. OAuth Google (Calendar/Contacts) e login

Rotas: `src/app/api/oauth/google/{start,callback}/route.ts`, `src/server/integrations/google/oauth.ts`, `src/app/auth/callback/route.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | CSRF de login OAuth (vincular conta Google do atacante à vítima) | `state` aleatório de 32 bytes, hash persistido, uso único, 10 min, vinculado ao usuário da sessão; PKCE S256 com verifier cifrado | `tests/integrations/google.test.ts` ("gera URL com escopo mínimo, PKCE e state", "rejeita callback de outro usuário (anti-CSRF) e consome o state") | Baixo |
| I | Vazamento de tokens OAuth | AES-256-GCM com `OAUTH_ENCRYPTION_KEY` (`src/lib/crypto.ts`); `encrypted_oauth_tokens` sem grants para cliente | `tests/integrations/google.test.ts` ("callback válido cifra tokens…"), `tests/db/rls.test.ts` ("tokens OAuth, webhooks e admins não são acessíveis ao cliente") | Médio: chave única sem rotação documentada |
| E | Escopo excessivo | Escopos mínimos por produto (`GOOGLE_SCOPES`) | `google.test.ts` | Baixo (Gmail/Drive ainda não implementados — BLK-07) |
| R | Revogação não efetiva | Revogação remove tokens locais | `google.test.ts` ("revogação remove tokens localmente") | Baixo |
| S | Open redirect em `/auth/callback?next=` | `next` aceito só se começar com `/app` ou for `/redefinir-senha` | **sem teste** | Baixo |
| S | Força bruta de login/cadastro/reset | Rate limit por IP e por conta (`login:ip` 20/10 min, `login:acct` 8/10 min, `signup:ip` 5/h, `reset:ip` 5/h) em `src/app/(auth)/actions.ts` | **sem teste** | Médio: sem MFA (não há implementação de MFA/TOTP no código) |

## 6. IA — prompt injection e ferramentas (risco 1–4)

Arquivos: `src/server/ai/orchestrator.ts`, `src/server/ai/executor.ts`, `src/server/ai/tools.ts`, `src/server/ai/agents.ts`, `src/server/ai/plans.ts`.

Distribuição atual em `src/server/ai/tools.ts`: risco 1 (leitura/consulta, ex.: `list_transactions`, `bank_balances`, `search_documents`), risco 2 (criação simples, ex.: `create_expense`/`create_income`, `create_task`, `create_reminder`, `create_card_purchase`, `create_automation`), risco 3 (`update_calendar_event`, `cancel_calendar_event`, `create_contact`), risco 4 (`request_payment_or_transfer`).

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| T/E | Prompt injection via documento, áudio ou mensagem encaminhada | System instruction declara conteúdo de terceiros como DADO (`orchestrator.ts`); o modelo só propõe `{tool, args}`; Zod valida; RLS autoriza | `tests/ai/assistant.test.ts` ("system instruction declara conteúdo de terceiros como dado") | **Médio/Alto**: a defesa é instrucional; não há classificador/filtro de injeção nem separação de canal de dados. Mitigado pelo teto de risco abaixo |
| E | Ferramenta inexistente ou fora do domínio do agente | Ferramenta desconhecida falha sem efeito; fora do escopo do agente ativo é recusada e registrada | `tests/ai/assistant.test.ts` ("chamada a ferramenta inexistente falha sem efeito"), `tests/ai/approvals-agents.test.ts` ("ferramenta fora do escopo do agente ativo é recusada (tool abuse)") | Baixo |
| E | Ação sensível sem consentimento humano | Risco ≥3 sempre exige aprovação com resumo, hash dos argumentos e expiração (30 min); valores ≥ R$ 5.000 também confirmam | `tests/ai/approvals-agents.test.ts` ("risco 3 sempre pede aprovação…", "aprovação expirada não executa…") | Baixo |
| E | Pagamento/transferência executado pela IA | Risco 4 nunca executa (status `blocked`); banco impede `succeeded` para risco 4 | `tests/ai/approvals-agents.test.ts` ("risco 4 nunca executa…", "banco impede que uma execução de risco 4 vire 'succeeded'") | Baixo |
| T | Troca de argumentos entre proposta e confirmação (TOCTOU) | `args_hash` gravado; revalidação antes de executar; banco bloqueia alteração de argumentos pendentes | `tests/ai/approvals-agents.test.ts` ("alterar argumentos de ação pendente é bloqueado no banco", "hash divergente invalida a aprovação") | Baixo |
| T | Duplicação por reenvio | `unique (workspace_id, idempotency_key)` em `ai_tool_executions`; planos não duplicam ações | `tests/ai/assistant.test.ts`, `tests/ai/plans-routing.test.ts` ("…reenvio não duplica ações") | Baixo |
| R | Usuário nega ter aprovado | Execuções com `decision`, `decided_at`; rejeição auditada (`write_audit`) | `tests/ai/approvals-agents.test.ts` ("rejeição é registrada e auditada") | Baixo |
| I | Memória/histórico vazando entre membros ou workspaces | Histórico e memórias só entram no contexto com `memory_enabled`; memórias por titular e workspace; dados sensíveis (senha, cartão, CPF) recusados | `tests/db/memories.test.ts` ("sem contaminação…", "recusa dados sensíveis…", "entra no contexto do assistente só com memória ativada…") | Baixo |
| I | Dados enviados ao Gemini (suboperador) | Somente o necessário ao pedido; sem opção de modelo local | — | Médio: depende de contrato/DPA com o Google (BLK-11) |
| D | Custo descontrolado (abuso de IA) | Limites mensais de mensagens/tokens por plano + teto global `GEMINI_MAX_MONTHLY_USD` (`checkLimits`); rate limit do chat 30/min por usuário e 60/min por IP | `tests/integrations/whatsapp-linking.test.ts` (plano sem WhatsApp não chama IA); **sem teste** de `checkLimits` nem do teto global | Médio: `/api/documents/[id]/extract` chama o Gemini **fora** de `checkLimits` e não grava `ai_usage` |

## 7. RLS / multi-tenant

Arquivos: `supabase/migrations/*_rls.sql` e demais migrations, `src/lib/db` (`asUser`/`asService`/`asAnon`).

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| I/T | Leitura/escrita entre tenants | Toda consulta de usuário via `db.asUser` (role `authenticated` + claims); políticas `app.can_read/can_write/is_member/can`; RLS em 100% das tabelas | `tests/db/rls.test.ts` ("Bob não lê nem altera…", "toda tabela pública tem RLS habilitada") e testes por módulo (`finance-core`, `shopping`, `habits`, `shared-expenses`, `booking`, `memories`, `push-subscriptions`, `crm` (não commitado), `business-finance` (não commitado)…) | Baixo |
| I | Item privado visível na família | `visibility` + `owner_id`; workspace pessoal não aceita membros | `tests/db/rls.test.ts` ("membro vê apenas itens compartilhados…", "pertencer à família não expõe o workspace pessoal") | Baixo |
| E | Membro amplia as próprias permissões | `set_member_permissions()` validada, auditada, sem autoedição; cliente não grava `workspace_members.permissions` | `tests/db/shared-expenses.test.ts` ("…JSON livre e autoedição são recusados"), `tests/db/roles-invitations.test.ts` | Baixo |
| E | Uso indevido de `asService` (bypass de RLS) no servidor | Convenção: só webhooks/jobs/admin, sempre filtrando `workspace_id` (`CLAUDE.md`, `docs/AGENT_BRIEF.md`) | sem verificação automática (lint/regra) | Médio: rotas de usuário ainda fazem `asService` pontual (ex.: `src/app/api/documents/route.ts` soma de storage; `src/app/api/documents/[id]/extract/route.ts` atualiza `documents` por `id` após checagem RLS) |
| I | Tabelas server-only acessadas pelo cliente | Sem grants para `anon`/`authenticated` | `tests/db/rls.test.ts`, `tests/db/idempotency.test.ts`, `tests/db/cost-report.test.ts`, `tests/db/admin-control.test.ts`, `tests/ai/plans-routing.test.ts` | Baixo |
| I | Tabela nova sem teste de isolamento | Regra do projeto exige teste no mesmo commit | `document_folders` (`supabase/migrations/20261130000301_document_folders_expiry.sql`, não commitado) **sem teste de isolamento** em `tests/db/` | Médio até o teste existir |

## 8. Uploads de documentos

Arquivos: `src/app/api/documents/route.ts`, `src/server/services/documents.ts`, bucket `documents` (`supabase/migrations/20261119000006_storage_and_reference_data.sql`).

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| T | Arquivo malicioso com MIME falso | Lista de MIME (PDF/JPEG/PNG/WEBP/TXT) + checagem de bytes mágicos (`sniffMime`) + ≤ 10 MB | `tests/unit/config-billing.test.ts` ("aceita PDF real e rejeita MIME falsificado") | **Médio**: sem antivírus; PDF pode conter JavaScript/links; TXT aceito por heurística (sem byte nulo) |
| T | Path traversal / sobrescrita | Nome sanitizado; caminho `<ws>/<owner>/<uuid>-<nome>`; `upsert: false`; política de storage por dono | `tests/db/rls.test.ts` ("não permite upload no caminho de outro usuário/workspace") | Baixo |
| I | Download de documento alheio | Checagem sob RLS antes da URL assinada de 60 s; bucket privado | `tests/db/rls.test.ts` ("objeto de storage só é legível por quem lê o documento") | Baixo: URL assinada vale 60 s para quem a obtiver |
| R | — | Auditoria `document.uploaded/accessed/deleted` | sem teste específico | Baixo |
| D | Esgotar armazenamento | `upload:<uid>` 20/10 min + `app.plan_limit(ws,'storage_mb')` | `tests/db/saas-plans.test.ts` (limites de plano) | Baixo |
| T | Duplicação por reenvio | `Idempotency-Key` | `tests/db/idempotency.test.ts` | Baixo |

## 9. Exportações (CSV/XLSX/PDF/JSON)

Arquivos: `src/server/reports/formats.ts`, `src/server/reports/monthly.ts`, `src/app/api/export/transactions/route.ts`, `src/app/api/reports/monthly/route.ts`, `src/app/api/account/export/route.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| T | CSV/fórmula injection (descrição vinda de banco, IA ou extrato) | `safeCell` prefixa `= + - @ TAB CR` com apóstrofo; XLSX grava texto como `inlineStr`, nunca fórmula | `tests/unit/report-formats.test.ts` ("neutraliza…", "export de lançamentos neutraliza descrição e categoria…", "textos viram inlineStr escapado, nunca fórmula…") | Baixo |
| I | Membro sem permissão exporta finanças | Relatório mensal exige `app.can(ws,'reports','export')` | `tests/db/monthly-report.test.ts` | **Médio**: `/api/export/transactions` **não** checa `reports.export` — qualquer membro que lê lançamentos sob RLS exporta CSV |
| D | Exportações em massa | `report:<uid>` 30/h; `export:<uid>` 3/h | sem teste | Médio: `/api/export/transactions` e `/api/memory/export` **sem rate limit** |
| R | — | Auditoria `report.exported`, `transactions.exported`, `account.exported`, `memory.exported` | sem teste específico | Baixo |

## 10. Agenda pública (`/agendar/[slug]`)

Arquivos: `src/app/agendar/[slug]/page.tsx`, `src/app/agendar/[slug]/actions.ts`, `src/app/agendar/cancelar/page.tsx`, `src/server/services/booking.ts`, `supabase/migrations/20261127000007_public_booking.sql`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| I | Visitante enxerga compromissos do dono | Role `anon` só alcança funções `security definer` (`booking_page_public`, `booking_busy_public` devolve só início/fim) | `tests/db/booking.test.ts` ("visitante vê só horários livres; compromissos do dono bloqueiam sem expor título") | Baixo |
| T | Reserva concorrente / sobreposição | `book_slot`: advisory lock por dono + checagem de sobreposição com folga; idempotente por `client_key` | `tests/db/booking.test.ts` ("duas reservas concorrentes…: só uma vence", "…idempotente pela chave do cliente", "recusa horário fora da grade…") | Baixo |
| S | Cancelamento por terceiro | Token aleatório de 24 bytes; só o hash é guardado (`cancel_booking`); cancelamento exige clique | `tests/db/booking.test.ts` ("…token errado não cancela") | Baixo |
| D | Spam / esgotamento da agenda | Honeypot (`website`); `booking:ip` 6/h, `booking:page` 60/h, `booking:cancel` 10/h | **sem teste** (honeypot e limites) | Médio: limite por página permite que um atacante bloqueie a agenda pública por 1 h; sem CAPTCHA |
| I | Indexação da página | `robots: noindex, nofollow` | sem teste | Baixo |
| I | Dados do visitante (nome/e-mail) | Gravados em `bookings` sob RLS do dono | `booking.test.ts` | Baixo (ver `docs/LGPD.md`) |

## 11. Convites de workspace (`/convite/[token]`)

Arquivos: `src/app/convite/[token]/page.tsx`, `src/server/services/members.ts`, `public.accept_invitation` (`supabase/migrations/20261127000003_roles_permissions.sql`).

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | Outra pessoa aceita o convite | Exige sessão; e-mail da conta precisa ser o convidado; token de 32 bytes, só hash guardado | `tests/db/roles-invitations.test.ts` ("outro e-mail não aceita; o convidado aceita uma única vez") | Baixo |
| T | Reuso de convite expirado/revogado | `accept_invitation` com `for update`, checa `accepted_at`, `revoked_at`, `expires_at` | `tests/db/roles-invitations.test.ts` ("convite expirado ou revogado não funciona") | Baixo |
| E | Convidar sem permissão / para workspace pessoal | `members.manage`; workspace pessoal recusa | `tests/db/roles-invitations.test.ts` | Baixo |
| D | Spam de convites | `invite:<uid>` 20/h (`src/app/app/membros/actions.ts`) | sem teste | Baixo |
| I | Token na URL (histórico/Referer) | `Referrer-Policy: strict-origin-when-cross-origin` (`next.config.ts`) | — | Baixo/Médio: token permanece no histórico do navegador até expirar |
| R | — | `workspace.invitation.accepted` auditado na função | `roles-invitations.test.ts` | Baixo |

## 12. Suporte com acesso autorizado

Arquivos: `src/app/app/actions.ts` (`openSupportCaseAction`), `src/server/services/inbox.ts` (`grantSupportAccess`, `supportReadConversations`), tabela `support_cases.data_access_granted_until`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| E/I | Operador lê conversas sem autorização do titular | Titular marca autorização ao abrir o chamado (72 h); concessão exige operador em `platform_admins`, autorização vigente e justificativa ≥ 10 caracteres; concessão limitada a min(2 h, fim da autorização) | `tests/integrations/inbox.test.ts` ("sem autorização do titular no chamado, suporte não acessa", "usuário comum não é operador de suporte") | Baixo no serviço; **porém** `grantSupportAccess`/`supportReadConversations` **não estão ligados a nenhuma tela** ainda |
| R | Acesso do suporte não rastreável | `support.access.granted` auditado; cada leitura auditada | `inbox.test.ts` | Baixo |
| E | Titular não consegue revogar antes do prazo | — | — | Médio: não há ação de revogação de `data_access_granted_until` na UI |

## 13. Super Admin (`/super-admin/*`)

Arquivos: `src/app/super-admin/layout.tsx`, páginas e `actions.ts` em `src/app/super-admin/**`, `src/server/admin/queries.ts`, `src/server/admin/control.ts`.

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| E | Usuário comum acessa o painel | `requirePlatformAdmin()` no layout **e** em cada página e em cada Server Action (configurações, custos, IA, planos) | `tests/db/rls.test.ts` (tabela `platform_admins` inacessível); **sem teste** do guard de página/ação | Baixo |
| I | Admin lê conteúdo de clientes | Sem bypass de RLS; só agregados via service role; PII mascarada (`maskPii`); RLS não concede leitura de mensagens ao super admin | `tests/db/rls.test.ts` ("ser super admin não concede leitura de mensagens via RLS") | Médio: queries de admin usam `asService` (sem RLS); a garantia é de código, não de banco |
| R | Ações administrativas sem trilha | `admin.view` por página (`auditAdminView`, chamado nas 13 páginas); mudanças de flag, prompt, rota de IA e taxa de custo auditadas | `tests/db/admin-control.test.ts` ("…mudança auditada", "publica versões…") | Baixo |
| T | Prompt de agente alterado maliciosamente | Versões em `agent_prompt_versions` (uma ativa, rollback), só service role | `tests/db/admin-control.test.ts` | Médio: conta de super admin comprometida altera o comportamento da IA para todos |
| S | Conta de admin comprometida | — | — | **Alto**: sem MFA obrigatório para `platform_admins` |

## 14. Transversal

| STRIDE | Ameaça | Mitigação existente | Teste | Residual |
|---|---|---|---|---|
| S | CSRF em rotas `fetch` mutáveis | `sameOrigin` em todas as rotas POST/DELETE de usuário (`src/server/http.ts`); Server Actions com proteção nativa do Next.js | **sem teste** de `sameOrigin` | Baixo |
| T | XSS | CSP sem scripts de terceiros (`next.config.ts`); React escapa saída | sem teste | Médio: CSP permite `'unsafe-inline'` em `script-src` |
| D | Limitador indisponível | `rateLimit` é fail-open | — | Médio |
| S | Cron disparado por terceiros | `CRON_SECRET` em tempo constante; sem segredo → 503 | **sem teste** da rota | Baixo |
| I | Segredos no cliente | Só `NEXT_PUBLIC_*` chegam ao navegador (`.env.example`) | `tests/unit/config-billing.test.ts` (estados não configurados) | Baixo |

---

## Lacunas priorizadas

1. **Prompt injection**: defesa só instrucional (`src/server/ai/orchestrator.ts`); considerar marcação/isolamento de conteúdo de terceiros e testes adversariais.
2. **MFA ausente**, inclusive para Super Admin.
3. `/api/export/transactions` sem checagem `reports.export` e sem rate limit.
4. `/api/documents/[id]/extract` fora de `checkLimits` e sem registro em `ai_usage`.
5. Uploads sem antivírus (pendente de serviço).
6. `document_folders` (não commitado) sem teste de isolamento.
7. Webhooks Pluggy, billing, Resend e Brevo sem rate limit; Brevo sem teste de verificação; Meta/Evolution/Brevo sem janela de tempo.
8. Fluxo de suporte implementado só no serviço (sem UI) e sem revogação pelo titular.
9. Nenhum teste de route handler (Origin, 401/429, cron, open redirect do `/auth/callback`).
10. CSP com `'unsafe-inline'` em scripts; `rateLimit` fail-open.
