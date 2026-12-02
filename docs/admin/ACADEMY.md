# App Assessor Academy

Tela: `/super-admin/academy`.

## Conteúdo
- **Preparando a plataforma para começar a vender** — checklist com 14 itens (domínio, banco, autenticação, e-mails,
  Gemini, WhatsApp, Open Finance, Asaas, preço, checkout, landing page, segurança, testes, homologação). Estado
  calculado com evidência real (`src/server/admin/readiness.ts`): configurado ≠ homologado; homologado exige uso real
  registrado (ex.: e-mail aceito, pagamento confirmado). Ninguém marca manualmente.
- **Trilha “Como administrar o App Assessor do zero”** — 6 lições, cada uma com tour, link da tela e marcação de
  conclusão por administrador.
- **Tours de cada tela** com estado (concluído, pausado no passo N).
- **Assistente de ajuda** (`src/lib/admin/help.ts`): responde perguntas frequentes a partir da documentação do painel,
  indica a tela, oferece o tour e avisa quando há dependência externa. Não usa IA externa, não executa operação e não lê
  dados de clientes.

## Tutoriais com capturas reais — pendência
As capturas ilustradas exigem sessão administrativa no ambiente de produção com dados fictícios. O E2E local roda sem
banco/autenticação, então as telas autenticadas não podem ser fotografadas aqui sem criar dados ou usar credenciais
reais. Registrado como pendência (ver `PRODUCTION_CHECKLIST.md`); nenhum mockup foi usado no lugar.
