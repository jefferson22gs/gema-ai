# Integrações — índice

Ponto de entrada para cada integração externa do GEMA AI. Detalhes operacionais ficam nas docs específicas citadas.

- **Regra geral:** nenhuma variável é obrigatória para o build. Integração sem credencial aparece como "Não configurado"
  (`integrationConfig()` em `src/lib/env.ts`, exposto em `GET /api/health` só como `configured`/`not_configured`).
- Composição das dependências reais: `src/server/runtime.ts` (cada adaptador devolve `null` quando falta variável).
- Variáveis: somente **nomes**, conforme `.env.example`. Segredos nunca em `NEXT_PUBLIC_*`.
- Liga/desliga por integração: `feature_flags` `integration.*` (migrations `20261119000006`, `20261120000001`, `20261127000001`),
  editáveis em `/super-admin/configuracoes`. Hoje essas flags são apenas informativas (ver lacuna I7).

Legenda de status (mesma do `IMPLEMENTATION_STATUS.md`): **Implementado** (código existe) · **Testado** (testes automatizados com
dublês/contrato) · **Sandbox** (validado no sandbox real do provedor) · **Homologado** (evidência em ambiente real) ·
**Aguardando credencial** (depende de bloqueio externo). Nenhuma integração está Sandbox ou Homologada até 30/11/2026.

## Resumo

| Integração | Status | Bloqueio |
|---|---|---|
| Supabase (Postgres, Auth, Storage) | Testado (PGlite com migrations reais) · Aguardando credencial | BLK-01 |
| Vercel (hospedagem + cron) | Implementado (config) · Aguardando credencial | BLK-02 |
| Gemini (IA, extração) | Testado (modelo roteirizado) · Aguardando credencial | BLK-04 |
| WhatsApp — Meta Cloud API | Testado (contrato) · Aguardando credencial | BLK-10, BLK-02 |
| WhatsApp — Whaileys | Testado (contrato) · Aguardando instância | BLK-03 |
| WhatsApp — Evolution API | Testado (contrato) · Aguardando instância | BLK-03 |
| E-mail — Resend | Testado (contrato) · Aguardando credencial | BLK-09 |
| E-mail — Brevo (fallback) | Testado (contrato) · Aguardando credencial | BLK-09 |
| Google OAuth / Calendar / People | Testado (contrato) · Aguardando credencial | BLK-07 |
| Login com Google (Supabase Auth) | Implementado · Aguardando configuração | BLK-01, BLK-07 |
| Open Finance — Pluggy | Testado (contrato) · Aguardando credencial | BLK-05 |
| Open Finance — Belvo | Stub "Não implementado" (testado) | — (sem contrato) |
| Web Push (VAPID) | Inscrição testada; envio implementado sem teste | chaves VAPID (sem BLK próprio) |
| Cobrança (BillingProvider / Asaas) | Envelope assinado testado; **Asaas não implementado** | BLK-06 |
| AgendaFácil365 | Planejado (sem código de integração) | aguarda API oficial |
| Sentry (observabilidade) | **Não implementado** (só variável) | — |

## Supabase

- **Adaptadores:** `src/lib/db/index.ts` (pool `postgres`, `db.asUser` / `db.asService` / `db.asAnon`), `src/lib/supabase/server.ts`
  (sessão SSR), `src/lib/supabase/browser.ts`, `src/lib/supabase/admin.ts` (service role: Storage e Auth admin), `src/proxy.ts`
  (refresh de sessão). Migrations em `supabase/migrations/`.
- **Variáveis:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `DATABASE_POOL_MAX`.
- **Docs:** `docs/DB_SCHEMA.md`, `docs/ERD.md`, `docs/RLS_AND_SECURITY.md`, `docs/RUNBOOK.md` (backup/restauração).
- **Testes:** `tests/db/*.test.ts` (PGlite com as migrations reais: RLS, isolamento, storage, exclusão de conta).
- **Status:** Testado localmente; projeto real não provisionado. **Bloqueio:** BLK-01.

## Vercel

- **Arquivos:** `vercel.json` (cron `/api/automations/dispatch` a cada 5 min, autenticado por `CRON_SECRET`), `next.config.ts` (headers/CSP).
- **Variáveis:** `NEXT_PUBLIC_APP_URL`, `APP_DOMAIN` (usada só em docs/scripts, não no código), `CRON_SECRET`, `ALLOW_DEMO_SEED` (`scripts/seed-demo.mjs`).
- **Docs:** `docs/VERCEL_DEPLOY.md`, `docs/DNS_CLOUDFLARE.md` (`docs/CLOUDFLARE_DNS.md` apenas redireciona), `docs/RELEASE_CHECKLIST.md`.
- **Testes:** `tests/e2e/*.spec.ts` (Playwright local); `tests/integrations/queue.test.ts` (fila usada pelo cron).
- **Status:** Implementado; deploy não realizado. **Bloqueio:** BLK-02. Plano Hobby só permite cron diário (ver `docs/VERCEL_DEPLOY.md`).

## Gemini (Google AI)

- **Adaptadores:** `src/server/ai/model.ts` (`GeminiModel`, function calling, timeout 25 s), `src/server/ai/extraction.ts`
  (`GeminiReceiptExtractor`, JSON validado por Zod), `src/server/ai/routing.ts` (modelo por agente/tarefa e custo), `src/server/ai/orchestrator.ts`.
- **Variáveis:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EXTRACTION_MODEL`, `GEMINI_MAX_MONTHLY_USD`, `GEMINI_PRICE_INPUT_PER_MTOK`, `GEMINI_PRICE_OUTPUT_PER_MTOK`.
- **Docs:** `docs/AI_TOOLS.md`, `docs/COSTS.md`.
- **Testes:** `tests/ai/assistant.test.ts`, `tests/ai/approvals-agents.test.ts`, `tests/ai/plans-routing.test.ts`, `tests/ai/capabilities.test.ts`
  (todos com `ScriptedModel` de `tests/support/fakes.ts`; o cliente `GeminiModel` real não tem teste de contrato).
- **Status:** Testado com dublê; sem chave real. **Bloqueio:** BLK-04 (também BLK-13 para pesquisa com grounding).

## WhatsApp

Contrato único `MessagingProvider` (`src/server/messaging/types.ts`). Rotas de webhook usam `handleWhatsAppWebhook`
(`src/server/messaging/webhook-route.ts`) e `acceptWebhook`/ingestão em `src/server/messaging/ingest.ts` (verifica, deduplica, enfileira
`whatsapp.inbound`). Vinculação de número: `src/server/messaging/verification.ts` (código `GEMA-XXXX-XXXX`, 15 min, 5 falhas/h).
Saída: Meta › Whaileys › Evolution (`primaryWhatsApp()` em `src/server/runtime.ts`). Variável comum: `NEXT_PUBLIC_WHATSAPP_NUMBER`
(número oficial exibido em Integrações, lido em `src/app/app/integracoes/actions.ts`).

Doc detalhada: `docs/WHATSAPP_PROVIDERS.md`. Testes comuns: `tests/integrations/whatsapp-linking.test.ts`, `tests/integrations/inbox.test.ts`.

### Meta Cloud API (oficial)

- **Adaptador:** `src/server/messaging/meta.ts` (`MetaCloudProvider`, `X-Hub-Signature-256`); rota `src/app/api/webhooks/meta/route.ts` (GET de verificação + POST).
- **Variáveis:** `META_WABA_PHONE_NUMBER_ID`, `META_WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`.
- **Testes:** `tests/integrations/whatsapp.test.ts`.
- **Status:** Testado (WA-03). Templates fora da janela de 24 h pendentes. **Bloqueio:** BLK-10 (+ BLK-02 para o webhook público).

### Whaileys (motor Baileys com botões)

- **Adaptador:** `src/server/messaging/whaileys.ts` (`WhaileysProvider`, HMAC com timestamp); rota `src/app/api/webhooks/whaileys/route.ts`.
- **Variáveis:** `WHAILEYS_API_URL`, `WHAILEYS_INSTANCE`, `WHAILEYS_TOKEN`, `WHAILEYS_WEBHOOK_SECRET`.
- **Testes:** `tests/integrations/whaileys.test.ts`.
- **Status:** Testado (WA-02); instância `gema-ai` não criada. Conector **não oficial** (risco de bloqueio do número). **Bloqueio:** BLK-03.

### Evolution API

- **Adaptador:** `src/server/messaging/evolution.ts` (`EvolutionProvider`, header `x-evo-secret`, token da instância); rota `src/app/api/webhooks/evolution/route.ts`.
- **Variáveis:** `EVOLUTION_API_URL`, `EVOLUTION_INSTANCE_TOKEN`, `EVOLUTION_INSTANCE`, `EVOLUTION_WEBHOOK_SECRET`, `EVOLUTION_INTERACTIVE`.
- **Docs:** `docs/EVOLUTION_DOCKER.md` (instância compartilhada existente ou host dedicado em `infra/evolution/`).
- **Testes:** `tests/integrations/evolution.test.ts`.
- **Status:** Testado (WA-01); instância não criada. Conector **não oficial**. Não tocar em outras instâncias da VM compartilhada. **Bloqueio:** BLK-03.

## E-mail

- **Adaptadores:** `src/server/email/providers.ts` (`ResendProvider`, `BrevoProvider`), `src/server/email/service.ts` (idempotência,
  fallback só em recusa comprovada, `applyEmailWebhook`), `src/server/email/templates.ts`, `src/server/email/index.ts` (ordem por `EMAIL_PRIMARY_PROVIDER`).
- **Webhooks:** `src/app/api/webhooks/resend/route.ts` (Svix) e `src/app/api/webhooks/brevo/route.ts` (Bearer).
- **Variáveis:** `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `BREVO_API_KEY`, `BREVO_WEBHOOK_SECRET`, `EMAIL_FROM`, `EMAIL_PRIMARY_PROVIDER`.
- **Docs:** `docs/EMAIL_DELIVERY.md`, `docs/DNS_CLOUDFLARE.md` (SPF/DKIM/DMARC). E-mails de autenticação saem pelo Supabase Auth (SMTP próprio).
- **Testes:** `tests/integrations/email.test.ts` (fallback Resend→Brevo, ambíguo sem reenvio, sem provedores, webhook sem regressão, escape);
  `tests/integrations/whatsapp.test.ts` (assinatura Svix).
- **Status:** Testado; sem chaves nem domínio verificado. **Bloqueio:** BLK-09.

## Google OAuth / Calendar / People

- **Adaptadores:** `src/server/integrations/google/oauth.ts` (state de uso único + PKCE, tokens cifrados AES-256-GCM via `src/lib/crypto.ts`),
  `gateway.ts` (chamadas à API com refresh), `sync.ts` (incremental por `syncToken`), `types.ts`. Rotas `src/app/api/oauth/google/start/route.ts`
  e `src/app/api/oauth/google/callback/route.ts`. Escopos: `calendar.events`, `calendar.freebusy`, `contacts`.
- **Variáveis:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `OAUTH_ENCRYPTION_KEY`.
- **Docs:** `docs/GOOGLE_OAUTH.md`.
- **Testes:** `tests/integrations/google.test.ts` (PKCE/state, anti-CSRF, tokens cifrados, criação de evento, sync com dedupe, revogação);
  `tests/unit/config-billing.test.ts` (exige as quatro variáveis).
- **Status:** Agenda testada (AG-01). Gmail (MAIL-01: sugestão de boletos, escopo `gmail.readonly`) e Drive (DRV-01: importação de arquivo escolhido, escopo `drive.file`) com contrato testado (`tests/integrations/google-gmail-drive.test.ts`), pedido de escopo incremental por recurso. Drive sem seletor na tela ainda (Google Picker, DRV-02). Meet não integrado. **Bloqueio:** BLK-07.

### Login com Google

- **Arquivos:** `src/app/(auth)/actions.ts` (`signInWithOAuth` do Supabase), `src/app/auth/callback/route.ts`.
- **Variável:** `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED` (botão só aparece com `true`).
- **Status:** Implementado; requer provedor Google configurado no Supabase Auth. **Bloqueio:** BLK-01/BLK-07. Sem teste automatizado.

## Open Finance

Interface `BankProvider` em `src/server/open-finance/types.ts`; sincronização em `src/server/open-finance/sync.ts` (fila `open_finance.sync`).

### Pluggy

- **Adaptador:** `src/server/open-finance/pluggy.ts` (`PluggyProvider`, `/v2/transactions` por cursor, webhook HMAC). Rotas:
  `src/app/api/open-finance/connect-token/route.ts`, `src/app/api/open-finance/items/route.ts`, `src/app/api/webhooks/pluggy/route.ts`.
- **Variáveis:** `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_WEBHOOK_SECRET`, `PLUGGY_INCLUDE_SANDBOX`.
- **Docs:** `docs/OPEN_FINANCE.md`.
- **Testes:** `tests/integrations/open-finance.test.ts` (13: auth, connect token, status, webhook, sync, dedupe, isolamento, 429, revogação).
- **Status:** Testado (OF-02/03); sandbox real pendente. Somente leitura. **Bloqueio:** BLK-05.

### Belvo

- **Adaptador:** `src/server/open-finance/belvo.ts` (`BelvoNotImplementedProvider` — toda chamada falha com erro explícito, sem dados simulados).
- **Variáveis:** nenhuma (não há `BELVO_*` em `.env.example`).
- **Testes:** `tests/integrations/belvo-stub.test.ts` (2).
- **Status:** Interface apenas (OF-05). Flag `integration.belvo` desligada. Sem bloqueio registrado (não contratado).

## Web Push (PWA)

- **Adaptadores:** `src/server/notifications/push.ts` (`sendWebPush`, biblioteca `web-push`), `src/server/notifications/push-subscriptions.ts`,
  rota `src/app/api/push/subscription/route.ts`, envio pelo dispatcher (`src/server/notifications/dispatcher.ts`) chamado no cron.
- **Variáveis:** `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (o `mailto:` do VAPID deriva de `EMAIL_FROM`).
- **Testes:** `tests/db/push-subscriptions.test.ts` (4: inscrição, validação, limite de 10 aparelhos, tabela sem acesso do cliente).
  O envio (`sendWebPush`) não tem teste; `tests/integrations/automations.test.ts` usa `sendPush: null`.
- **Status:** Implementado (UX-06 testada na inscrição); entrega real depende das chaves VAPID. Sem bloqueio próprio em `BLOCKERS.md`.

## Cobrança (BillingProvider / Asaas)

- **Adaptador:** `src/server/billing/provider.ts` — `UnconfiguredBillingProvider` (checkout responde "não configurado"; nada é simulado) e
  `SignedEnvelopeBillingProvider` (envelope normalizado com header `x-gema-signature: t=,v1=`; `createCheckout` ainda devolve erro).
  `applyBillingEvent` é idempotente por (`provider`, `provider_event_id`) e aplica carência de 7 dias. Rota `src/app/api/webhooks/billing/route.ts`.
  Planos/cupons/entitlements: `src/server/billing/plans.ts`.
- **Variáveis:** `BILLING_PROVIDER`, `BILLING_WEBHOOK_SECRET`. (`ASAAS_API_KEY` e `ASAAS_WEBHOOK_SECRET`, citadas em BLK-06, **não existem** em `.env.example` nem no código.)
- **Testes:** `tests/unit/config-billing.test.ts` (checkout sem provedor não simula cobrança; pagamento aplicado uma vez; carência),
  `tests/integrations/whatsapp.test.ts` (HMAC com timestamp), `tests/db/saas-plans.test.ts` (planos, cupons, entitlements).
- **Status:** Envelope testado; **nenhum adaptador Asaas** (PAY-01 e SAAS-02 Pendentes). **Bloqueio:** BLK-06.

## AgendaFácil365 (planejado)

- **Arquivos:** apenas o status em `src/lib/env.ts` (`configured: false`) e a menção em `src/server/ai/tools.ts`. Flag `integration.agendafacil365` desligada.
- **Docs:** `docs/AGENDA_FACIL_CONNECTOR.md` (contrato proposto).
- **Status:** Aguardando API oficial do AgendaFácil365.

## Sentry (observabilidade)

- **Variável:** `SENTRY_DSN` (lida por `env.sentryDsn()` em `src/lib/env.ts`, mas sem nenhum uso e sem pacote Sentry no `package.json`).
- **Status:** Não implementado.

## Outras variáveis de `.env.example`

| Variável | Uso |
|---|---|
| `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_DPO_EMAIL` | Página `/contato` (`src/app/(site)/contato/page.tsx`); encarregado LGPD (BLK-11) |
| `ALLOW_DEMO_SEED` | `scripts/seed-demo.mjs` (nunca em produção) |

Variáveis lidas no código e ausentes de `.env.example`: `E2E_PORT` (`playwright.config.ts`) e `SCREENSHOTS` (`tests/e2e/screenshots.spec.ts`) —
só testes; `NODE_ENV`/`VERCEL_ENV` — fornecidas pela plataforma.

## Lacunas encontradas

| ID | Lacuna | Onde |
|---|---|---|
| I1 | `SENTRY_DSN` documentada, sem SDK nem uso. | `.env.example`, `src/lib/env.ts` |
| I2 | `APP_DOMAIN` documentada, não lida pelo código (só citada em docs). | `.env.example` |
| I3 | BLK-06 cita `ASAAS_API_KEY`/`ASAAS_WEBHOOK_SECRET`, ausentes de `.env.example`; não há adaptador Asaas. | `BLOCKERS.md`, `src/server/billing/provider.ts` |
| I4 | `env.geminiModel()` (padrão `gemini-2.5-flash`) e `env.geminiMaxMonthlyUsd()` não são usados; o código lê `process.env` direto com padrão `gemini-flash-latest`. | `src/lib/env.ts`, `src/server/ai/model.ts`, `src/server/ai/orchestrator.ts` |
| I5 | `GeminiModel`/`GeminiReceiptExtractor` sem teste de contrato (só dublê `ScriptedModel`). | `src/server/ai/model.ts`, `src/server/ai/extraction.ts` |
| I6 | Envio Web Push (`sendWebPush`) sem teste, inclusive limpeza de inscrição expirada (404/410). | `src/server/notifications/push.ts` |
| I7 | Flags `integration.*` não são consultadas pelo código (só `ai.plans`, `ai.model_routing`, `public.booking`, `signup.open` têm efeito): desligar uma integração no Super Admin não a desativa. | `src/server/admin/control.ts`, migrations `20261119000006`, `20261127000001` |
| I8 | Login com Google sem teste automatizado. | `src/app/(auth)/actions.ts` |
| I9 | `integrationConfig()` marca Pluggy como não configurada sem `PLUGGY_WEBHOOK_SECRET`, mas `bankProvider()` funciona sem ele (webhooks recusados). Status exibido diverge do comportamento. | `src/lib/env.ts`, `src/server/runtime.ts` |
| I10 | `integrationConfig()` exige `META_WEBHOOK_VERIFY_TOKEN` para "configurado", mas `metaProvider()` não depende dele (só a verificação GET do webhook). | `src/lib/env.ts`, `src/server/runtime.ts` |
