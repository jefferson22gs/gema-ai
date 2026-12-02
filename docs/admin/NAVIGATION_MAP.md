# Mapa de navegação do Control Center

Fonte única: `src/lib/admin/navigation.ts` (sidebar, busca, breadcrumbs e permissões do menu).
Teste: `tests/unit/admin-navigation.test.ts` — todo item aponta para página real e toda página está no menu.

| Categoria | Tela | Rota | Permissão |
|---|---|---|---|
| Visão executiva | Visão geral | `/super-admin` | overview.read |
| | Financeiro SaaS | `/super-admin/financeiro` | billing.read |
| | Custos e lucratividade | `/super-admin/custos` | billing.read |
| | Simulador de crescimento | `/super-admin/simulador` | billing.read |
| Clientes e comercial | Clientes (+ perfil 360° `/clientes/[id]`) | `/super-admin/clientes` | clients.read |
| | Assinaturas (ativas, testes, pagamentos, inadimplência, cortesias, cancelamentos) | `/super-admin/assinaturas` | billing.read |
| | Plano e cupons | `/super-admin/planos` | billing.read |
| | Afiliados e indicações | `/super-admin/crescimento?aba=afiliados` | content.read |
| Comunicação e suporte | WhatsApp (visão, conexão, clientes, filas, atendimento, configurações, segurança) | `/super-admin/whatsapp` | integrations.read |
| | Central de suporte | `/super-admin/suporte` | support.read |
| | E-mails e templates | `/super-admin/emails` | integrations.read |
| | Canais | `/super-admin/canais` | integrations.read |
| Inteligência artificial | Agentes e modelos | `/super-admin/ia` | ai.read |
| | Prompts e playground | `/super-admin/ia/prompts` | ai.read |
| | Automações (SaaS + clientes) | `/super-admin/automacoes` | operations.read |
| Integrações | Central de integrações | `/super-admin/integracoes` | integrations.read |
| | Open Finance (Pluggy) | `/super-admin/integracoes/open-finance` | integrations.read |
| Marketing e crescimento | Editor da landing page | `/super-admin/site` | content.read |
| | Funil e campanhas | `/super-admin/crescimento?aba=funil` | content.read |
| Infraestrutura e segurança | Monitoramento | `/super-admin/monitoramento` | operations.read |
| | Auditoria e segurança | `/super-admin/auditoria` | audit.read |
| Administração | Equipe e permissões | `/super-admin/equipe` | team.manage |
| | Configurações (feature flags) | `/super-admin/configuracoes` | settings.manage |
| | Academy e checklist | `/super-admin/academy` | training.read |

Exportações: `/super-admin/clientes/exportar` (CSV mascarado) e `/super-admin/financeiro/exportar?formato=csv|xlsx|pdf`.
PWA administrativa: `/super-admin/manifest.webmanifest` (id e escopo `/super-admin`).

Compatibilidade: todas as rotas antigas (`/clientes`, `/planos`, `/integracoes`, `/whatsapp`, `/canais`, `/emails`,
`/automacoes`, `/ia`, `/custos`, `/monitoramento`, `/auditoria`, `/financeiro`, `/configuracoes`, `/simulador`) continuam
no mesmo endereço; o menu horizontal antigo foi substituído pela sidebar.
