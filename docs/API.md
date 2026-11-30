# API HTTP (Route Handlers)

Referência das rotas em `src/app/api/**/route.ts` e `src/app/auth/callback/route.ts`, extraída do código (F0-04).
Mutações de tela (formulários) usam Server Actions e **não** estão aqui; veja `docs/ROUTES.md`.

## Convenções comuns

| Tema | Implementação | Arquivo |
|---|---|---|
| Resposta JSON | `json(data, status)` sempre com `cache-control: no-store` | `src/server/http.ts` |
| Erros de domínio | `DomainError` → `not_found` 404 · `invalid` 422 · `conflict` 409 · `forbidden` 403 · `limit` 429 · `not_configured` 503; inesperado → 500 `{ error: "Erro interno." }` | `src/server/http.ts` (`errorResponse`) |
| Sessão | `getSession()` valida com `supabase.auth.getUser()` (não confia só no cookie); sem sessão → 401 (API) ou redirect `/entrar` (OAuth) | `src/server/session.ts` |
| Anti-CSRF | `sameOrigin(req)`: exige cabeçalho `Origin` cujo host = `x-forwarded-host`/`host`; sem `Origin` → recusa (403) | `src/server/http.ts` |
| Rate limit | `rateLimit(bucket, max, janelaSeg=60)` — janela fixa no Postgres (`public.rate_limit_hit`, só `service_role`). **Fail-open**: erro no limitador libera a requisição | `src/server/http.ts`, `supabase/migrations/20261119000004_platform_ops.sql` |
| IP do cliente | `cf-connecting-ip` → `x-real-ip` → primeiro `x-forwarded-for` | `src/server/http.ts` (`clientIp`) |
| Corpo bruto | `readRawBody(req, maxBytes)` (padrão 1 MB) → 413 se exceder | `src/server/http.ts` |
| Idempotency-Key | Cabeçalho `Idempotency-Key` (8–128 caracteres `[A-Za-z0-9_\-:.]`); inválido → 400. Mesma chave + mesmo corpo → resposta gravada com `Idempotent-Replayed: true`; corpo diferente → 422; em processamento → 409; 5xx/exceção libera a chave; validade 24 h (tabela `idempotency_keys`, só service role) | `src/server/idempotency.ts`, `supabase/migrations/20261127000006_idempotency_keys.sql` |
| Webhooks | Verificação antes de usar o corpo; inválido → 401 e registro em `provider_webhook_events` **sem payload**; válido com `provider_event_id` repetido → `duplicate` | `src/server/webhooks/verify.ts`, `src/server/webhooks/log.ts` |
| Proxy | `src/proxy.ts` só renova cookies e redireciona `/app/*` e `/super-admin/*` sem usuário para `/entrar` (checagem otimista; autorização real é no servidor + RLS). Não cobre `/api/*` | `src/proxy.ts` |
| Headers globais | CSP (`default-src 'self'`, `frame-ancestors 'none'`, `frame-src https://connect.pluggy.ai`, `form-action 'self' https://accounts.google.com`), HSTS 2 anos + preload, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` | `next.config.ts` |

## Tabela-resumo

Legenda — Auth: **S** sessão · **W** assinatura/segredo de webhook · **C** `CRON_SECRET` · **P** pública. Origin: checa `sameOrigin`. RL: rate limit. Idem: aceita `Idempotency-Key`.

| Método | Rota | Auth | Origin | RL (bucket · máx/janela) | Idem | Propósito |
|---|---|---|---|---|---|---|
| GET | `/api/health` | P | — | — | — | Saúde mínima (banco + integrações configuradas) |
| POST | `/api/ai/chat` | S | sim | `chat:user:<uid>` 30/60 s **e** `chat:ip:<ip>` 60/60 s | — (dedupe por `clientMessageId`) | Mensagem ao assistente; confirmar/cancelar ação pendente |
| GET | `/api/search?q=` | S | — | `search:<uid>` 120/60 s | — | Busca global (Ctrl+K) sob RLS |
| POST | `/api/documents` | S | sim | `upload:<uid>` 20/600 s | **sim** (escopo `documents:<ws>`) | Upload de documento |
| GET | `/api/documents/[id]` | S | — | — | — | Redireciona para URL assinada (60 s) |
| DELETE | `/api/documents/[id]` | S | sim | — | — | Exclui documento próprio |
| POST | `/api/documents/[id]/extract` | S | sim | `extract:<uid>` 10/600 s | — | Extração por IA (fica `pending_review`) |
| GET | `/api/account/export` | S | — | `export:<uid>` 3/3600 s | — | Portabilidade LGPD (JSON) |
| GET | `/api/memory/export` | S | — | — | — | Exporta memórias do assistente (JSON) |
| GET | `/api/export/transactions` | S | — | — | — | CSV dos últimos 500 lançamentos |
| GET | `/api/reports/monthly?month=&format=` | S | — | `report:<uid>` 30/3600 s | — | Relatório mensal PDF/XLSX/CSV |
| POST | `/api/open-finance/connect-token` | S | sim | `of:token:<uid>` 10/600 s | — | Token do widget Pluggy Connect |
| POST | `/api/open-finance/items` | S | sim | `of:items:<uid>` 10/600 s | **sim** (escopo `of:items:<ws>`) | Registra conexão após o widget |
| POST | `/api/push/subscription` | S | sim | `push:sub:<uid>` 20/3600 s | — (upsert por `endpoint`) | Grava inscrição Web Push |
| DELETE | `/api/push/subscription` | S | sim | — | — | Remove inscrição Web Push |
| GET | `/api/oauth/google/start?product=` | S | — | `oauth:start:<uid>` 10/60 s | — | Inicia OAuth Google (Calendar/Contacts) |
| GET | `/api/oauth/google/callback` | S + `state` | — | — | — (`state` de uso único) | Conclui OAuth Google |
| GET | `/auth/callback?code=&next=` | P (código Supabase) | — | — | — | Troca código por sessão (e-mail, Google login, reset) |
| GET/POST | `/api/automations/dispatch` | C | — | — | — (tudo idempotente) | Cron: lembretes, automações, fila, outbox |
| GET | `/api/webhooks/meta` | `hub.verify_token` | — | — | — | Verificação de assinatura da Meta |
| POST | `/api/webhooks/meta` | W (HMAC) | — | `wh:meta:<ip>` 600/60 s | — (dedupe por mensagem) | WhatsApp Cloud API |
| POST | `/api/webhooks/evolution` | W (segredo) | — | `wh:evolution:<ip>` 600/60 s | — (dedupe por mensagem) | Evolution API |
| POST | `/api/webhooks/whaileys` | W (HMAC + timestamp) | — | `wh:whaileys:<ip>` 600/60 s | — (dedupe por `key.id`) | Motor Whaileys |
| POST | `/api/webhooks/pluggy` | W (HMAC + timestamp) | — | — | — (dedupe por `eventId`) | Open Finance Pluggy |
| POST | `/api/webhooks/billing` | W (HMAC + timestamp) | — | — | — (dedupe em `billing_events`) | Cobrança (envelope genérico) |
| POST | `/api/webhooks/resend` | W (Svix) | — | — | — (dedupe por `svix-id`) | Status de entrega de e-mail |
| POST | `/api/webhooks/brevo` | W (Bearer) | — | — | — (dedupe por `message-id:evento`) | Status de entrega de e-mail |

O nome do provedor no bucket `wh:<nome>:<ip>` vem de `provider.name` (`src/server/messaging/*.ts`).

---

## Detalhe por rota

### `GET /api/health` — `src/app/api/health/route.ts`
- Pública, sem segredos nem dados de clientes. Testa `select 1` via service role.
- 200 `{ status: "ok", time, database: "ok"|"not_configured", integrations: { <chave>: "configured"|"not_configured" } }`.
- 503 `{ status: "degraded", database: "error", ... }` se o banco falhar.

### `POST /api/ai/chat` — `src/app/api/ai/chat/route.ts`
- Origin obrigatório (403 "Origem inválida."), sessão (401), rate limit por usuário e por IP (429).
- Corpo (Zod, união por `action`):
  - `{ action: "message", clientMessageId: uuid, conversationId?: uuid, text?: string ≤ 4000 (MAX_TEXT_CHARS), media?: { mimeType ≤ 100, base64 ≤ 12.000.000 } }`
  - `{ action: "confirm", executionId: uuid }` → `{ outcome }`
  - `{ action: "cancel", executionId: uuid }` → `{ cancelled }`
- Resposta `message`: resultado de `handleUserMessage` (`conversationId`, `reply`, `outcomes`, `duplicate`). Dedupe pela chave `providerMessageId = <uid>:<clientMessageId>`.
- Erros: 400 "Requisição inválida." / "Mensagem vazia."; 422 para mídia inválida/grande/não suportada; demais via `errorResponse`.
- Limites de plano e teto global de custo (`GEMINI_MAX_MONTHLY_USD`, padrão 50) são aplicados dentro do orquestrador (`checkLimits` em `src/server/ai/orchestrator.ts`) e devolvidos como resposta textual, não como código HTTP.

### `GET /api/search?q=` — `src/app/api/search/route.ts`
- Sessão + `search:<uid>` 120/min. Termo cortado em 80 caracteres; < 2 caracteres busca só comandos (`src/server/services/search.ts`).
- 200 `{ hits }` (sob `db.asUser`, RLS). Erros via `errorResponse`.

### `POST /api/documents` — `src/app/api/documents/route.ts`
- Origin, sessão, `SUPABASE_SERVICE_ROLE_KEY` (503 "Armazenamento não configurado"), `upload:<uid>` 20/10 min.
- `multipart/form-data`: `file` (obrigatório), `kind` ∈ `receipt|invoice|contract|id|other` (padrão `other`).
- Validação (`validateUpload` em `src/server/services/documents.ts`): não vazio, ≤ 10 MB, MIME declarado ∈ PDF/JPEG/PNG/WEBP/TXT **e** igual ao MIME detectado pelos bytes mágicos (`sniffMime`); nome sanitizado.
- Limite de armazenamento do plano (`app.plan_limit(ws, 'storage_mb')`) → 413 "Limite de armazenamento do plano atingido.".
- Caminho `documents/<workspace>/<owner>/<uuid>-<nome>`, `upsert: false`; metadados inseridos sob RLS.
- `Idempotency-Key` suportado (hash = nome + tipo + bytes).
- Respostas: 201 `{ id }`; 400 (arquivo ausente / chave inválida); 409/422 (idempotência); 413; 422 (validação); 502 "Falha ao armazenar o arquivo.".

### `GET /api/documents/[id]` — `src/app/api/documents/[id]/route.ts`
- Sessão; documento buscado sob RLS (`getDocument`); 404 se não visível.
- Gera URL assinada de 60 s com `download` e responde **302** para ela; audita `document.accessed`.
- Erros: 401, 404, 502 "Falha ao gerar link.", 503 armazenamento não configurado.

### `DELETE /api/documents/[id]`
- Origin + sessão. Soft-delete apenas se `owner_id = usuário` e no workspace ativo; remove o objeto do Storage; audita `document.deleted`.
- 200 `{ ok: true }`; 404 "Documento não encontrado.".

### `POST /api/documents/[id]/extract` — `src/app/api/documents/[id]/extract/route.ts`
- Origin, sessão, Gemini configurado (503), Storage (503), `extract:<uid>` 10/10 min.
- Só PDF/imagem (422 para `text/plain`). Status do documento: `extracting` → `extracted`/`failed`; grava `document_extractions`.
- 200 `{ extraction, review: "pending_review" }`; 502 "Falha ao ler o arquivo." / "Não foi possível extrair dados deste documento.".

### `GET /api/account/export` — `src/app/api/account/export/route.ts`
- Sessão + `export:<uid>` 3/h. JSON anexo `gema-ai-meus-dados-AAAA-MM-DD.json` com: perfil, preferências, consentimentos, workspaces, e as tabelas `transactions`, `calendar_events`, `tasks`, `projects`, `contacts`, `reminders`, `documents` (metadados), `conversations`, `messages` filtradas por `owner_id`. Audita `account.exported`.

### `GET /api/memory/export` — `src/app/api/memory/export/route.ts`
- Sessão. JSON anexo `memorias-gema.json` com as memórias do titular no workspace ativo (`exportMemories`); audita `memory.exported`.

### `GET /api/export/transactions` — `src/app/api/export/transactions/route.ts`
- Sessão. CSV anexo `lancamentos-AAAA-MM-DD.csv` com até 500 lançamentos visíveis sob RLS (`listTransactions`), colunas `data,tipo,descricao,categoria,valor,status,vencimento`; células neutralizadas contra CSV injection (`safeCell` em `src/server/reports/formats.ts`). Audita `transactions.exported`.

### `GET /api/reports/monthly` — `src/app/api/reports/monthly/route.ts`
- Sessão; `format` ∈ `pdf|xlsx|csv` (400 "Formato inválido."); `report:<uid>` 30/h.
- Exige permissão `app.can(ws, 'reports', 'export')` (403 via `DomainError` em `src/server/reports/monthly.ts`).
- Resposta binária/texto com `content-disposition: attachment; filename="relatorio-<mês>.<ext>"` e `nosniff`. Audita `report.exported`.

### `POST /api/open-finance/connect-token` — `src/app/api/open-finance/connect-token/route.ts`
- Origin, sessão, Pluggy configurado (503), `of:token:<uid>` 10/10 min.
- Corpo opcional `{ itemId?: string }` (reconexão). Sem `itemId`: checa entitlement `open_finance` e limite `bank_connections` do plano (`requireEntitlement`/`requireUnderLimit`).
- `clientUserId` = id do usuário; `webhookUrl` só se `NEXT_PUBLIC_APP_URL` for HTTPS.
- 200 `{ token, includeSandbox }`; erros de plano via `errorResponse` (403/429).

### `POST /api/open-finance/items` — `src/app/api/open-finance/items/route.ts`
- Origin, sessão, Pluggy (503), `of:items:<uid>` 10/10 min, `Idempotency-Key` aceito.
- Corpo `{ itemId: string 1..100 }` (400 se inválido). O servidor **relê o item na Pluggy** (não confia no navegador), faz `upsertConnection` para o usuário da sessão e enfileira `open_finance.sync` (dedupe `of:initial:<conexão>`).
- 201 `{ connectionId, status }`.

### `POST|DELETE /api/push/subscription` — `src/app/api/push/subscription/route.ts`
- Origin + sessão. POST exige VAPID configurado (503) e `push:sub:<uid>` 20/h; corpo = `PushSubscription` validada (`subscriptionSchema` em `src/server/notifications/push-subscriptions.ts`: endpoint HTTPS de serviço de push conhecido, chaves base64url; máx. 10 aparelhos). 201 `{ ok: true }`.
- DELETE corpo `{ endpoint: string }` → `{ removed }`; 400 se ausente.

### `GET /api/oauth/google/start?product=calendar|contacts` — `src/app/api/oauth/google/start/route.ts`
- Sem sessão → redirect `/entrar`. Sem configuração → `/app/integracoes?google=nao_configurado`; produto inválido → `?google=produto_invalido`; limite `oauth:start:<uid>` 10/min → `?google=limite`.
- Gera `state` (32 bytes, hash persistido, uso único, 10 min) + PKCE S256 (verifier cifrado) em `oauth_states`; redireciona ao Google com `access_type=offline`, `prompt=consent` (`src/server/integrations/google/oauth.ts`).

### `GET /api/oauth/google/callback` — `src/app/api/oauth/google/callback/route.ts`
- Exige sessão; `completeGoogleOAuth` consome o `state` (delete … returning), confere que pertence ao usuário da sessão e troca o código com o verifier; tokens gravados cifrados (AES-256-GCM).
- Redireciona para `/app/integracoes?google=conectado` ou `?erro=<motivo>`.

### `GET /auth/callback` — `src/app/auth/callback/route.ts`
- Troca `code` do Supabase Auth por sessão. `next` só é aceito se começar com `/app` ou for `/redefinir-senha` (anti open-redirect); senão `/app`.
- Erro → redirect `/entrar?erro=callback`.

### `GET|POST /api/automations/dispatch` — `src/app/api/automations/dispatch/route.ts`
- `Authorization: Bearer <CRON_SECRET>` comparado em tempo constante (`safeEqual`); sem segredo configurado → 503; inválido → 401 "não autorizado".
- Agendado a cada 5 min em `vercel.json`. Ordem: lembretes vencidos → automações vencidas → enfileira `open_finance.schedule` (1/dia) e `patrimony.snapshot` (dia 1) → `runJobs` → `dispatchOutbox` (e-mail, WhatsApp, push) → purga de `idempotency_keys` vencidas.
- 200 `{ ok, at, reminders, automations, jobs, outbox, idempotencyPurged }`.

### Webhooks WhatsApp — `src/app/api/webhooks/{meta,evolution,whaileys}/route.ts` → `src/server/messaging/webhook-route.ts`
- Sem provedor configurado → 503. Rate limit `wh:<provedor>:<ip>` 600/min (429). Corpo máx.: Meta 1 MB; Evolution e Whaileys 12 MB (mídia base64).
- Verificação (`provider.receive`):
  - Meta: `X-Hub-Signature-256 = sha256=HMAC(META_APP_SECRET, corpo)` (`verifyMetaSignature`).
  - Evolution: cabeçalho `x-evo-secret` = `EVOLUTION_WEBHOOK_SECRET` em tempo constante; `apikey` do corpo é ignorado; instância diferente, grupos e status ignorados (`src/server/messaging/evolution.ts`).
  - Whaileys: `x-whaileys-timestamp` (ms, janela 5 min) + `x-whaileys-signature` = HMAC-SHA256(`<ts>.<corpo>`) (`verifyWhaileysSignature` em `src/server/messaging/whaileys.ts`).
- Após verificar: registra em `provider_webhook_events`, ignora `fromMe`, **enfileira** `whatsapp.inbound` (dedupe `wa:<provedor>:<messageId>`, 4 tentativas) e drena a fila com `after()`; o cron reprocessa falhas (`src/server/messaging/ingest.ts`).
- Respostas: 200 `{ status: "queued"|"ignored"|"duplicate", queued }`; 401 "assinatura inválida"; 413; 429; 500 "erro interno" (para o provedor reentregar).
- `GET /api/webhooks/meta`: `hub.mode=subscribe` + `hub.verify_token` = `META_WEBHOOK_VERIFY_TOKEN` (tempo constante) → 200 com `hub.challenge`; senão 403.

### `POST /api/webhooks/pluggy` — `src/app/api/webhooks/pluggy/route.ts`
- Pluggy não configurada → 503; corpo ≤ 200 KB. `X-Pluggy-Signature: t=<unix>,v1=<hex>` = HMAC-SHA256(`PLUGGY_WEBHOOK_SECRET`, `<t>.<corpo>`), janela 5 min, `timingSafeEqual` (`src/server/open-finance/pluggy.ts`); sem segredo → recusa.
- Payload não é confiável: só `eventId`, `event`, `itemId` são usados. `item/deleted` revoga a conexão; eventos de item/transações enfileiram `open_finance.sync` (dedupe por conexão em janela de 2 min).
- 200 `{ status: "queued"|"processed"|"ignored"|"duplicate" }`; 401; 413.

### `POST /api/webhooks/billing` — `src/app/api/webhooks/billing/route.ts`
- Provedor de `BILLING_PROVIDER`/`BILLING_WEBHOOK_SECRET` (`src/server/billing/provider.ts`). Sem provedor: `UnconfiguredBillingProvider` recusa tudo → 503.
- Envelope genérico: `x-gema-signature: t=<unix>,v1=<hex>` (`verifyTimestampedHmac`, janela 5 min). Evento aplicado por `applyBillingEvent` (idempotente por `(provider, provider_event_id)` em `billing_events`; carência de 7 dias em falha).
- 200 `{ status: "applied"|"duplicate" }`; 401; 413.
- Observação: o checkout (`createCheckout`) ainda não está implementado para nenhum provedor real (BLK-06).

### `POST /api/webhooks/resend` — `src/app/api/webhooks/resend/route.ts`
- `RESEND_WEBHOOK_SECRET` obrigatório (503). Svix: `svix-id`, `svix-timestamp` (janela 5 min), `svix-signature` (`verifySvixSignature`). Dedupe por `svix-id`.
- Mapeia `email.delivered|bounced|complained|failed` → status do e-mail (`applyEmailWebhook`). 200 `{ status: "ok"|"duplicate" }`; 401; 413.

### `POST /api/webhooks/brevo` — `src/app/api/webhooks/brevo/route.ts`
- `BREVO_WEBHOOK_SECRET` obrigatório (503). `Authorization: Bearer <segredo>` em tempo constante (`verifySharedSecret`). Sem timestamp; dedupe por `message-id:evento`.
- Mapeia `delivered`, `hard_bounce`/`soft_bounce` → `bounced`, `blocked`/`invalid_email`/`error`/`spam` → `failed`. 200 `{ status: "ok"|"duplicate" }`; 401; 413.

## Lacunas observadas (para o backlog)

- Sem rate limit: `/api/webhooks/pluggy`, `/api/webhooks/billing`, `/api/webhooks/resend`, `/api/webhooks/brevo`, `/api/oauth/google/callback`, `/api/memory/export`, `/api/export/transactions`, `GET`/`DELETE /api/documents/[id]`, `DELETE /api/push/subscription`, `/auth/callback`.
- `/api/export/transactions` não checa a permissão `reports.export` (o relatório mensal checa) e corta em 500 linhas sem avisar.
- `/api/documents/[id]/extract` não registra uso em `ai_usage` nem passa pelos limites de plano/teto global de custo de IA (só pelo rate limit).
- `/api/account/export` não inclui tabelas mais novas (hábitos, compras, despesas compartilhadas, memórias, CRM, finanças empresariais etc.).
- `rateLimit` é fail-open (erro no banco libera a requisição).
- Nenhum teste automatizado exercita os route handlers diretamente (Origin, 401/403/429); os testes cobrem as funções de domínio.
