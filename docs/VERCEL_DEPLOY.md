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
- Projeto Vercel `appassessor` (conta locakarveiculos-ops), deploy por upload da CLI — ainda sem Git conectado (PAT sem permissão de push no repo Locakar).
- URL: https://appassessor.vercel.app (domínio `appassessor.com.br` aguarda Cloudflare). `NEXT_PUBLIC_APP_URL` aponta para essa URL até o domínio ativar; ao trocar, atualizar a variável e o `site_url` do Supabase Auth e republicar.
- Banco: Supabase `Appassessor` (us-east-1), pooler em modo transação (porta 6543).
- Fora de produção de propósito: Evolution (VM de outro projeto), Resend (chave recusada), Google, Pluggy, Asaas, Meta.
