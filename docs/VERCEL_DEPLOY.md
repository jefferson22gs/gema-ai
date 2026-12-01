# Deploy na Vercel

1. Importar o repositório GitHub na Vercel (framework Next.js detectado).
2. Variáveis em **Production** e **Preview** (separar projetos Supabase de preview e produção).
   Mínimo para o painel: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`.
   Demais conforme integrações (ver `.env.example`).
3. `NEXT_PUBLIC_*` são embutidas no build: após alterar, faça redeploy.
4. Cron: o projeto `appassessor` está no plano **Hobby**, que só aceita cron diário — `vercel.json` agenda `/api/automations/dispatch` às 01:07 UTC. Isso basta para o expurgo LGPD (01h UTC) e limpeza do Storage, mas **lembretes, automações e a fila de jobs ficam atrasados até 24 h**. **Resolvido sem custo:** job `appassessor-dispatch` no `pg_cron` do Supabase (a cada 5 min) chama a rota via `pg_net` com `Authorization: Bearer` lido do Vault (`appassessor_cron_secret`), nunca em texto no job. O cron diário da Vercel fica como redundância. Ao trocar o domínio, atualizar a URL do job (`cron.alter_job`).
5. Supabase Auth → URL Configuration: Site URL = `NEXT_PUBLIC_APP_URL`; Redirect URLs: `<url>/auth/callback`.
6. Webhooks a cadastrar nos provedores:
   - Meta: `<url>/api/webhooks/meta` (verify token = `META_WEBHOOK_VERIFY_TOKEN`)
   - Evolution: `<url>/api/webhooks/evolution` com header `x-evo-secret` (definido por `evo.sh create`; variáveis via `evo.sh push-env`)
   - Whaileys: `<url>/api/webhooks/whaileys` (definido ao criar a instância com `wh.sh create`; variáveis via `wh.sh push-env`)
   - Resend: `<url>/api/webhooks/resend` · Brevo: `<url>/api/webhooks/brevo` (Authorization Bearer)
   - Billing: `<url>/api/webhooks/billing`
7. Verificar `GET /api/health` após o deploy.

Funções serverless da Vercel executam apenas requisições curtas. Sessões WhatsApp ficam no host Evolution.


## Produção atual (30/11/2026)
- Projeto Vercel `appassessor` (conta locakarveiculos-ops) conectado ao GitHub `locakarveiculos-ops/appassessor` (01/12/2026): push na `main` publica em produção automaticamente. `origin` local = esse repositório; o antigo `jefferson22gs/gema-ai` ficou como remoto `gema-ai` (backup). Deploy manual pela CLI continua possível.
- URL: **https://appassessor.com.br** (ativo em 30/11/2026, certificado Let's Encrypt emitido pela Vercel). `www` redireciona (308) para a raiz. DNS na Cloudflare com registros **DNS only (nuvem cinza)**: `A @ 216.198.79.1` e `CNAME www → *.vercel-dns-017.com`. Com proxy laranja o site dá erro 525.
- `NEXT_PUBLIC_APP_URL`, `site_url` do Supabase Auth e o job `appassessor-dispatch` do pg_cron apontam para o domínio próprio.
- Banco: Supabase `App Assessor` (us-east-1), pooler em modo transação (porta 6543).
- Fora de produção de propósito: Evolution (VM de outro projeto), Resend (chave recusada), Google, Pluggy, Asaas, Meta.
