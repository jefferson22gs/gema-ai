# Google OAuth (Calendar + People)

## Configuração no Google Cloud

1. Criar projeto e habilitar **Google Calendar API** e **People API**.
2. Tela de consentimento OAuth (externo), domínio verificado, links de privacidade/termos.
3. Credencial "Aplicativo da Web" com redirect: `https://<APP_DOMAIN>/api/oauth/google/callback` (e `http://localhost:3000/...` em dev).
4. Variáveis: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `OAUTH_ENCRYPTION_KEY` (32 bytes base64).
5. Escopos `calendar.events` e `contacts` são sensíveis: publicação para o público exige **verificação do app pelo Google**.

## Escopos (mínimos, por produto)

| Produto | Escopos |
|---|---|
| Agenda | `calendar.events`, `calendar.freebusy` |
| Contatos | `contacts` |
| Gmail (MAIL-01) | `gmail.readonly` — **restrito** (verificação + avaliação de segurança CASA antes de publicar) |
| Drive (DRV-01) | `drive.file` — **não sensível** (só arquivos escolhidos no Google Picker ou criados pelo app) |

### Por que esses escopos (fonte: developers.google.com/workspace/gmail/api/auth/scopes, .../drive/api/guides/api-specific-auth)
- Gmail: `gmail.metadata` não dá acesso ao corpo e a doc de `users.messages.list` diz que o parâmetro `q` "cannot be used" com ele;
  `gmail.addons.current.message.readonly` só vale dentro de add-on. Para achar linha digitável no corpo/anexo o mínimo é `gmail.readonly`.
  Nada além de id da mensagem, assunto (≤120), remetente, linha digitável, valor e vencimento é persistido (`gmail_bill_suggestions`).
- Drive: `drive.readonly` é restrito e lê o Drive inteiro; `drive.file` basta para importar o arquivo que o titular escolhe.
  Pendente: Google Picker na UI (exige chave de API do navegador + App ID) — sem ele, ids não escolhidos devolvem 404.
- Escopo incremental: `?product=gmail|drive` pede só o próprio escopo (`include_granted_scopes=true`); token sem o escopo
  exigido (consentimento granular desmarcado) não conecta nem é guardado.

## Fluxo

`/api/oauth/google/start?product=calendar|contacts` → state (hash salvo, uso único, 10 min) + PKCE S256
→ Google → `/callback` valida state **e** usuário da sessão → troca code → tokens cifrados em
`encrypted_oauth_tokens` → `integrations.status = connected`. Refresh automático; `invalid_grant` marca erro e pede reconexão.
Desconectar revoga no Google (best-effort) e apaga tokens locais.

## Sincronização

- GEMA → Google: somente após confirmação; `extendedProperties.private.gemaOrigin = gema-ai`; `external_id` persistido.
- Google → GEMA: "Sincronizar agora" (incremental por `syncToken`, reinício em 410), dedupe por `external_id`, atualização só se `etag` mudou.
- Pendente: canal de push (`events.watch`) e reconciliação bidirecional de edições (P1).

Login com Google (Supabase Auth) é separado: configure o provedor Google no Supabase e defina `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED=true`.
