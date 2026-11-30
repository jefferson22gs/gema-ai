# Bloqueios externos

Itens que dependem de ação humana, contratação, credencial ou aprovação. Cada um referencia tarefas do backlog.

| ID | Bloqueio | Ação humana necessária | Tarefas afetadas | Desde |
|---|---|---|---|---|
| BLK-01 | Supabase de produção: projeto `Appassessor` (us-east-1) **provisionado e migrado em 30/11/2026** (44 migrations, 109 tabelas com RLS, bucket `documents` privado, advisor sem erro). **Falta só `DATABASE_URL`** (senha do banco não é exposta pela API) | Enviar a connection string do pooler (Settings → Database) ou autorizar o reset da senha do banco | Todos os fluxos reais (A–P), E2E autenticado | 19/11/2026 |
| BLK-02 | Domínio `appassessor.com.br` / deploy Vercel | **Resolvido em 30/11/2026: produção ativa em https://appassessor.com.br** (Vercel + Supabase, SSL, cron a cada 5 min). Pendente só: token Cloudflare sem permissão (DNS foi feito no painel pelo usuário) e push no repo Locakar. Histórico: tokens Vercel válidos (conta locakarveiculos-ops, sem projeto Appassessor ainda); **token Cloudflare inválido** (erro 1000) e zona `appassessor.com.br` não encontrada; **PATs GitHub sem permissão de push** em `locakarveiculos-ops/appassessor` (repo vazio). Ação: novo token Cloudflare com Zone:DNS:Edit (e zona criada/NS apontados no Registro.br), PAT com Contents:write, e então deploy | Webhooks WhatsApp, OAuth Google, PWA instalável real | 19/11/2026 |
| BLK-03 | Instância `gema-ai` na Evolution/Whaileys não criada | Autorizar `evo.sh create` / `wh.sh create` (requer BLK-02) e parear o número | WA-* homologação, Fluxos A/B/C/M | 20/11/2026 |
| BLK-04 | `GEMINI_API_KEY` | Criar chave no Google AI Studio / Vertex e definir teto de custo | IA real, transcrição, OCR, pesquisa com grounding | 19/11/2026 |
| BLK-05 | Pluggy (Open Finance) | Conta Pluggy (plano gratuito só permite o conector de sandbox "Pluggy Bank") → `PLUGGY_CLIENT_ID/SECRET` + signing secret de webhook `PLUGGY_WEBHOOK_SECRET`; app em HTTPS público (BLK-02). Bancos reais exigem contrato pago (decisão do proprietário) | OF-02..04 homologação, Fluxo D | 26/11/2026 |
| BLK-06 | Asaas (cobranças SaaS e clientes) | Conta sandbox Asaas → `ASAAS_API_KEY`, `ASAAS_WEBHOOK_SECRET` | PAY-*, SAAS-*, Fluxos J/N | 26/11/2026 |
| BLK-07 | Google Cloud OAuth (Calendar, People, Gmail, Drive, Meet) | Projeto GCP, tela de consentimento, verificação do app para escopos sensíveis/restritos — Gmail usa `gmail.readonly` (RESTRITO: exige verificação do Google **e** avaliação de segurança CASA anual); Drive usa `drive.file` (não sensível) mas precisa do Google Picker com `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` e `NEXT_PUBLIC_GOOGLE_APP_ID` | AG-*, MAIL-*, DRV-*, MEET-* | 19/11/2026 |
| BLK-08 | Provedor fiscal homologado (NFS-e) | Escolher provedor (ex.: emissor homologado/padrão nacional), certificado digital A1 da empresa de teste | FIS-* emissão, Fluxo K | 26/11/2026 |
| BLK-09 | Resend/Brevo | Verificado em 30/11/2026: **chave Resend recebida é recusada (401)**. Enviar chave nova; DKIM/SPF/`send`/`rsend` entram no DNS junto com BLK-02 | Notificações por e-mail reais | 19/11/2026 |
| BLK-10 | WhatsApp Cloud API (Meta) | Conta Business verificada, número, templates aprovados | WA-CLOUD-*, avisos fora da janela 24 h | 19/11/2026 |
| BLK-11 | Revisão jurídica (LGPD, termos, DPO) | Advogado/DPO revisar minutas, definir encarregado | LGPD-*, publicação comercial | 19/11/2026 |
| BLK-12 | Lojas de aplicativos | Contas Google Play / Apple Developer, ambiente macOS para iOS | APP-* builds nativos | 26/11/2026 |
| BLK-13 | Pesquisa web / preços de viagens | Gemini com grounding (BLK-04) ou provedor de busca contratado | RES-* resultados reais | 26/11/2026 |
