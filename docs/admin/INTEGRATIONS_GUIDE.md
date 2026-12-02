# Guia de integrações

**Liga/desliga (02/12/2026):** cada integração tem uma chave na Central de Integrações; o motor do WhatsApp, o número público e o e-mail principal são escolhidos no painel, sem deploy. Credenciais continuam no servidor.

Chaves ficam **somente** nas variáveis de ambiente do servidor (Vercel → Settings → Environment Variables). O painel
mostra situação, teste somente leitura e instruções; nunca exibe nem guarda segredo. Depois de alterar variável,
republique e use “Testar conexões agora” em Integrações.

| Integração | Variáveis | Situação em 02/12/2026 | Observações |
|---|---|---|---|
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` | Operacional | Banco, Auth (e-mail + Google) e Storage |
| Gemini | `GEMINI_API_KEY`, `GEMINI_MAX_MONTHLY_USD` | Configurado | Custos por agente em IA |
| Google OAuth | `GOOGLE_CLIENT_ID/SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED` | Login homologado; app publicado | Agenda/Contatos (sensíveis) e Gmail (restrito) exigem verificação do Google |
| WhatsApp — Whaileys | `WHAILEYS_API_URL/INSTANCE/TOKEN/WEBHOOK_SECRET` | Instância `appassessor` criada; **sem pareamento** | Webhook `/api/webhooks/whaileys`. O motor não gerou QR no teste de 01/12 (todas as sessões da VM caíam) |
| Pluggy | `PLUGGY_CLIENT_ID/SECRET`, `PLUGGY_WEBHOOK_SECRET`, `PLUGGY_INCLUDE_SANDBOX` | Credenciais válidas; falta segredo do webhook | Bancos reais exigem contrato pago |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM` | Chave definida; DNS publicado; **domínio ainda não verificado** no Resend | Clicar “Verify DNS records” no painel Resend |
| Brevo | `BREVO_API_KEY` | Não configurado | Reserva opcional |
| Asaas | `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_ENV` | Não configurado | Sandbox primeiro |
| Meta Cloud API | `META_*` | Não configurado | Alternativa oficial ao número central |
| Evolution | `EVOLUTION_*` | Não configurado | Alternativa de motor |
| Sentry | `SENTRY_DSN` | Não configurado | Opcional |
| Cloudflare | — (DNS) | Zona com registros Vercel e Resend | Token guardado só localmente para manutenção de DNS |
| Provedor fiscal | — | Não escolhido | Decisão do proprietário |

## Passo a passo resumido
- **WhatsApp**: WhatsApp → Conexão → Conectar → ler QR no celular do chip central (Aparelhos conectados). Diagnóstico na
  aba Filas e em Monitoramento.
- **Pluggy**: painel Pluggy → Applications → Configure → Webhooks: URL `https://appassessor.com.br/api/webhooks/pluggy`,
  evento All; copiar o signing secret para `PLUGGY_WEBHOOK_SECRET`.
- **Resend**: resend.com/domains → appassessor.com.br → Verify. Depois, enviar e-mail de teste.
- **Asaas**: criar conta sandbox, gerar chave e token de webhook; homologar checkout ponta a ponta antes de produção.
