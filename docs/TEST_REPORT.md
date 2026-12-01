# Relatório de testes — 19/11/2026

Ambiente: Windows, Node 26.13, sem credenciais de provedores. Integrações externas testadas por
**mocks de contrato apenas nos testes**. Banco: Postgres real (PGlite/WASM) aplicando as migrations do repositório.

## Verificação mais recente — 30/11/2026

Pipeline local concluído: **716 testes unitários/integração e 52 E2E aprovados**; lint, typecheck e build
com código de saída 0. Evidência local: `.pipeline-out.txt` (arquivo temporário, não versionado).
Os resultados históricos abaixo são de etapas anteriores, não a contagem atual.

Rebranding App Assessor: 6 testes em `tests/unit/brand.test.ts`, regressões de vínculo WhatsApp/e-mail/relatórios e
revisão visual local de landing (desktop claro/escuro e mobile claro), login desktop escuro e 404 mobile escuro.
Capturas em `docs/screenshots/brand/`; script `scripts/brand-screenshots.mjs`. Essas capturas não homologam telas
autenticadas, integrações reais nem domínio em produção. Revisão independente deste diff interrompida por limite
da API; revisão local de MFA, prefixos de vínculo e migration não identificou bloqueador nesses trechos. Não é
aprovação independente nem encerramento da HML-02.

| Item | Testes | O que garante |
|---|---|---|
| WA-06 | `tests/integrations/whatsapp-documents.test.ts` (7), `tests/db/channel-documents.test.ts` (3) | PDF/TXT e extrato CSV/OFX do WhatsApp vão ao cofre privado; tipo pelo conteúdo; reentrega e concorrência não duplicam; permissão antes do Storage; extrato abre prévia sem lançar nada |
| FIS-01 | `tests/unit/nfse-draft.test.ts` (5) | Rascunho de NFS-e validado (CPF/CNPJ, ISS em centavos); provedor padrão nunca emite |
| AG-03 | `tests/unit/meeting-minutes.test.ts` (4), `tests/db/meeting-tasks.test.ts` (4) | Ata → decisões/tarefas só com marcação explícita; prévia não grava; sem duplicar; palavras acentuadas |
| APP-01 | `tests/unit/mobile-config.test.ts` (3) | Wrapper nativo só HTTPS, sem depuração, domínio como placeholder |
| F1-07 | `tests/unit/mfa.test.ts` (5), E2E `/entrar/codigo` | 2º fator obrigatório quando ativo (falha fechado), remoção protegida, redirect seguro |
| SEC-03 | `tests/db/route-handlers.test.ts` (7), `tests/integrations/webhook-replay.test.ts`, `tests/unit/rate-limit-fail-mode.test.ts`, `tests/unit/flags-coverage.test.ts` | Handlers reais (401/403/429/503), anti-replay de 24 h, fail-closed opcional, toda flag com efeito |
| RES-01 | `tests/unit/research-grounding.test.ts` (5) | Pesquisa recusada sem fonte do provedor, com pouca cobertura ou com link inventado |

- **HML-02**: a primeira revisão independente terminou sem relatório utilizável (a ferramenta bloqueou a entrega).
  Uma nova revisão de código está em andamento; não há parecer nem aprovação até ela concluir.
- Nenhuma integração promovida a Sandbox ou Homologada por esses testes locais: todos os provedores externos
  (WhatsApp, Gemini, Pluggy, Google, Supabase em produção) seguem sem credencial (`BLOCKERS.md`).

## Resultados históricos

| Etapa | Comando | Resultado |
|---|---|---|
| Lint | `npm run lint` | 0 erros, 0 avisos |
| Typecheck | `npm run typecheck` | 0 erros |
| Unit/integração/RLS | `npm test` | **108/108** (11 arquivos; 20/11/2026, inclui Whaileys e Evolution) |
| Build | `npm run build` | sucesso, 61 rotas |
| E2E | `PW_CHANNEL=chrome npm run test:e2e` | **42/42** (desktop + Pixel 7) |
| Audit | `npm audit --omit=dev --audit-level=high` | 0 vulnerabilidades |

## Critérios de aceite

| # | Critério | Teste | Status |
|---|---|---|---|
| 1 | Cadastro cria workspace pessoal | `tests/db/rls.test.ts` (trigger em `auth.users`) | ✅ banco · login real pendente de Supabase |
| 2 | Isolamento entre tenants (API + RLS) | `rls.test.ts`, `automations.test.ts` (briefing de outro ws vazio) | ✅ |
| 3 | 2 despesas, sem duplicar no webhook repetido | `assistant.test.ts`, `whatsapp.test.ts` | ✅ |
| 4 | Áudio com 3 ações, estados independentes | `assistant.test.ts` | ✅ (modelo roteirizado) |
| 5 | Timezone e conflito não silencioso | `assistant.test.ts`, `time-money.test.ts` | ✅ |
| 6 | Google (mock) com confirmação e id externo | `assistant.test.ts`, `google.test.ts` | ✅ contrato · real pendente |
| 7 | Resend falha → Brevo; ambíguo não duplica | `email.test.ts` | ✅ contrato · real pendente |
| 8 | Webhook inválido rejeitado e logado | `whatsapp.test.ts`, `whaileys.test.ts` (+ Meta, Svix, billing) | ✅ |
| — | Evolution: `x-evo-secret` (ausente/errado/vazio ⇒ rejeitado), instância diferente, grupo, `fromMe`, `@lid`, texto/imagem/áudio base64/documento, token da instância, sessão fechada tratada | `evolution.test.ts` | ✅ contrato · real pendente |
| — | Whaileys: HMAC/anti-replay, dedupe por `key.id`, `fromMe`, LID, botões ✅ Confirmar, "2" cancela, áudio inline, sessão 409 | `whaileys.test.ts` | ✅ contrato · real pendente |
| 9 | Briefing só com dados autorizados, sem inventar | `automations.test.ts` | ✅ |
| 10 | Lembrete recorrente 1×/ocorrência com DST | `automations.test.ts`, `time-money.test.ts` | ✅ |
| 11 | Upload privado sem acesso cruzado | `rls.test.ts` (storage), `config-billing.test.ts` (MIME) | ✅ políticas · Storage real pendente |
| 12 | Superadmin sem mensagens pessoais | `rls.test.ts` | ✅ |
| 13 | E2E mobile+desktop, a11y, PWA | `tests/e2e/public.spec.ts` | ✅ páginas públicas e estados não configurados · fluxo autenticado pendente de Supabase de teste |
| 14 | Build/lint/typecheck | acima | ✅ |

## Não testado (exige ambiente real)
Login/cadastro reais no Supabase Auth, Storage real, chamadas reais ao Gemini, Resend, Brevo, Google,
Meta e Evolution, cron em produção, push no navegador, Docker do host Evolution.

Capturas do ambiente de teste: `docs/screenshots/`.
