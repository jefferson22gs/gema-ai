# Rotas de página (App Router)

Inventário de todas as páginas `src/app/**/page.tsx`. Rotas de API (`route.ts`) estão em `docs/API.md`.

## Como a autenticação funciona

| Camada | Arquivo | O que faz |
|---|---|---|
| Proxy (otimista) | `src/proxy.ts` | Renova cookies do Supabase. Sem usuário em `/app/**` ou `/super-admin/**` ⇒ redireciona para `/entrar?next=<caminho>`. **Não é barreira de segurança.** Matcher: `/app/:path*`, `/super-admin/:path*`, `/entrar`, `/cadastro`, `/auth/:path*`, `/convite/:path*`. |
| Sessão | `src/server/session.ts` → `requireSession()` | Valida o usuário com `supabase.auth.getUser()`, carrega perfil e workspaces via `db.asUser` (RLS). Sem sessão ⇒ `redirect("/entrar")`. Sem `DATABASE_URL` ⇒ erro tratado por `src/app/app/error.tsx`. Workspace ativo vem do cookie `gema_ws`. |
| Super Admin | `requirePlatformAdmin()` | Exige linha em `platform_admins` (qualquer papel: `super_admin` ou `support`). Caso contrário ⇒ `redirect("/app")`. Aplicado no layout `src/app/super-admin/layout.tsx` **e** em cada página. |
| Permissão de módulo | `app.can(workspace, módulo, ação)` (`supabase/migrations/20261127000003_roles_permissions.sql`) | Matriz `role_permissions` + override por membro. Aplicada pelo banco (políticas RLS restritivas) e, em algumas telas, também na UI. |
| Página pública com banco | `db.asAnon` | Role `anon`; só alcança funções `security definer` (ex.: agenda pública). |

Legenda da coluna **Autenticação**: **Pública** (sem login) · **Sessão** (`requireSession`) · **Super admin** (`requirePlatformAdmin`).

Legenda da coluna **Permissão de módulo**: módulo × ação de `app.can` que controla os dados exibidos. "RLS" = aplicada só pelo banco (a tela mostra lista vazia em vez de aviso); "RLS + UI" = a tela também verifica e mostra estado "Sem permissão/Sem acesso". "Titular" = dados sempre privados ao próprio usuário, sem módulo.

Páginas marcadas **(não commitado)** existem no disco mas ainda não estão rastreadas pelo git (`git status --short`).

## Site público — `src/app/(site)/`

| Caminho | Arquivo | Propósito | Autenticação | Permissão |
|---|---|---|---|---|
| `/` | `src/app/(site)/page.tsx` | Página inicial de marketing | Pública | — |
| `/recursos` | `src/app/(site)/recursos/page.tsx` | Lista de recursos | Pública | — |
| `/como-funciona` | `src/app/(site)/como-funciona/page.tsx` | Explicação do produto | Pública | — |
| `/planos` | `src/app/(site)/planos/page.tsx` | Planos e preços (lidos do banco) | Pública | — |
| `/demo` | `src/app/(site)/demo/page.tsx` | Demonstração com dados fictícios, sem conta (`src/lib/demo/scenario.ts`) | Pública | — |
| `/seguranca` | `src/app/(site)/seguranca/page.tsx` | Práticas de segurança | Pública | — |
| `/privacidade` | `src/app/(site)/privacidade/page.tsx` | Política de privacidade (minuta para revisão jurídica — BLK-11) | Pública | — |
| `/termos` | `src/app/(site)/termos/page.tsx` | Termos de uso (minuta — BLK-11) | Pública | — |
| `/contato` | `src/app/(site)/contato/page.tsx` | Contato | Pública | — |

## Autenticação — `src/app/(auth)/`

| Caminho | Arquivo | Propósito | Autenticação | Permissão |
|---|---|---|---|---|
| `/entrar` | `src/app/(auth)/entrar/page.tsx` | Login (aceita `?next=`) | Pública | — |
| `/cadastro` | `src/app/(auth)/cadastro/page.tsx` | Criar conta; bloqueado quando a flag `signup.open` está desligada (`src/app/(auth)/actions.ts`) | Pública | — |
| `/recuperar-senha` | `src/app/(auth)/recuperar-senha/page.tsx` | Pedido de redefinição de senha | Pública | — |
| `/redefinir-senha` | `src/app/(auth)/redefinir-senha/page.tsx` | Definir nova senha (após link do e-mail) | Pública (sessão de recuperação do Supabase) | — |

`/auth/callback` é um route handler (`src/app/auth/callback/route.ts`), não página — ver `docs/API.md`.

## Páginas públicas avulsas

| Caminho | Arquivo | Propósito | Autenticação | Permissão |
|---|---|---|---|---|
| `/agendar/[slug]` | `src/app/agendar/[slug]/page.tsx` | Página pública de agendamento: mostra só horários livres (`db.asAnon` + `publicAvailability`). `noindex`. Slug validado `^[a-z0-9-]{3,40}$`. | Pública (`anon`) | — (flag `public.booking` controla novas reservas) |
| `/agendar/cancelar` | `src/app/agendar/cancelar/page.tsx` | Cancelamento por `?token=` com clique explícito. `noindex`. | Pública | — |
| `/convite/[token]` | `src/app/convite/[token]/page.tsx` | Aceitar convite de workspace. Mostra a página sem login; **aceitar** exige sessão (`getSession`) e e-mail do convite. `noindex`. | Pública para ver; Sessão para aceitar | — |
| `/offline` | `src/app/offline/page.tsx` | Fallback do PWA sem conexão | Pública | — |

## Painel do usuário — `src/app/app/` (layout `src/app/app/layout.tsx`)

O layout mostra a barra lateral (`src/components/app/nav.tsx`, itens em `src/components/app/nav-items.ts`), seletor de workspace, sino de notificações, atalho do Super Admin (só para `platform_admins`), alternância de tema, sair e a busca global (Ctrl+K, `src/components/app/command-palette.tsx`). Sem `NEXT_PUBLIC_SUPABASE_*` o layout mostra `SetupRequired`.

| Caminho | Arquivo | Propósito | Autenticação | Permissão de módulo |
|---|---|---|---|---|
| `/app` | `src/app/app/page.tsx` | Início: briefing do dia, indicadores, mini calendário, próximas ações, insights, pergunta rápida. Redireciona para `/app/onboarding` se o onboarding não foi concluído. | Sessão | Agrega finance/calendar/tasks via RLS |
| `/app/onboarding` | `src/app/app/onboarding/page.tsx` | Configuração inicial (nome, fuso, nome do assistente, tipo de uso, briefing 07:00) | Sessão | Titular |
| `/app/assistente` | `src/app/app/assistente/page.tsx` | Chat com o assistente (texto e áudio); aceita `?q=` e `?sugestao=` | Sessão | Titular (ferramentas respeitam RLS/módulos) |
| `/app/conversas` | `src/app/app/conversas/page.tsx` | Inbox de conversas (painel e WhatsApp), modo de atendimento, resposta humana, notas internas | Sessão | Titular (conversas sempre privadas) |
| `/app/aprovacoes` | `src/app/app/aprovacoes/page.tsx` | Central de aprovações de ações de risco e planos multi-etapa | Sessão | Titular |
| `/app/agenda` | `src/app/app/agenda/page.tsx` | Agenda (semana), novo compromisso, conflitos | Sessão | `calendar` (RLS) |
| `/app/agenda/publica` | `src/app/app/agenda/publica/page.tsx` | Gerenciar até 3 páginas públicas de agendamento e ver reservas | Sessão | Titular (`booking_pages` só do dono) |
| `/app/financas` | `src/app/app/financas/page.tsx` | Visão geral financeira e novo lançamento | Sessão | `finance` (RLS) |
| `/app/financas/bancos` | `src/app/app/financas/bancos/page.tsx` | Open Finance (Pluggy): conectar, sincronizar, revogar | Sessão | `banking` (RLS) |
| `/app/financas/transacoes` | `src/app/app/financas/transacoes/page.tsx` | Lançamentos com filtros, marcar como pago, recategorizar | Sessão | `finance` (RLS) |
| `/app/financas/importar` | `src/app/app/financas/importar/page.tsx` | Importar extrato OFX/CSV com prévia; regras de categorização | Sessão | `finance` (RLS) |
| `/app/financas/cartoes` | `src/app/app/financas/cartoes/page.tsx` | Cartões, faturas, compras parceladas, pagamento de fatura | Sessão | `finance` (RLS) |
| `/app/financas/fluxo` | `src/app/app/financas/fluxo/page.tsx` | Fluxo de caixa projetado, indicador de saúde financeira, recorrências detectadas | Sessão | `finance` (RLS) |
| `/app/financas/orcamentos` | `src/app/app/financas/orcamentos/page.tsx` | Limites mensais por categoria | Sessão | `finance` (RLS) |
| `/app/financas/planejamento` | `src/app/app/financas/planejamento/page.tsx` | Metas e dívidas; comparação bola de neve × avalanche | Sessão | `finance` (RLS) |
| `/app/financas/patrimonio` | `src/app/app/financas/patrimonio/page.tsx` | Bens, passivos, patrimônio líquido e evolução | Sessão | `finance` (RLS) |
| `/app/financas/relatorios` | `src/app/app/financas/relatorios/page.tsx` | Relatório mensal; exportação PDF/XLSX/CSV | Sessão | `reports.export` (RLS + UI: "Sem permissão") |
| `/app/tarefas` | `src/app/app/tarefas/page.tsx` | Tarefas em lista ou Kanban, checklist, dependências, comentários | Sessão | `tasks` (RLS) |
| `/app/projetos` | `src/app/app/projetos/page.tsx` | Projetos que agrupam tarefas | Sessão | `tasks` (RLS) |
| `/app/habitos` | `src/app/app/habitos/page.tsx` | Hábitos diários/semanais e sequência | Sessão | Sem módulo (`app.is_member` + dono) |
| `/app/memoria` | `src/app/app/memoria/page.tsx` | Memória do assistente: ver, corrigir, fixar, exportar, apagar | Sessão | Titular |
| `/app/compras` | `src/app/app/compras/page.tsx` | Listas de compras privadas ou compartilhadas | Sessão | `shopping` (RLS + UI — ver lacuna abaixo) |
| `/app/familia` | `src/app/app/familia/page.tsx` | Despesas divididas, saldos e acertos (só em workspace de família) | Sessão | `shared_expenses` (RLS) |
| `/app/contatos` | `src/app/app/contatos/page.tsx` | Contatos (E.164), etiquetas, notas | Sessão | `contacts` (RLS) |
| `/app/documentos` | `src/app/app/documentos/page.tsx` | Envio (até 10 MB), extração assistida, abrir (URL assinada 60 s), excluir | Sessão | `documents` (RLS) |
| `/app/briefings` | `src/app/app/briefings/page.tsx` | Briefing 360° do dia e briefings agendados | Sessão | Agrega via RLS |
| `/app/automacoes` | `src/app/app/automacoes/page.tsx` | Modelos de automação, lembretes, execuções | Sessão | Titular (`automation_rules` só do dono; módulo `automations` não é verificado) |
| `/app/integracoes` | `src/app/app/integracoes/page.tsx` | Google Agenda/Contatos (OAuth), WhatsApp (código GEMA-XXXX-XXXX), privacidade no WhatsApp | Sessão | Titular |
| `/app/notificacoes` | `src/app/app/notificacoes/page.tsx` | Central de notificações; marcar todas como lidas | Sessão | Titular |
| `/app/membros` | `src/app/app/membros/page.tsx` | Membros, papéis, permissões individuais, convites | Sessão | `members.manage` (RLS + UI) |
| `/app/configuracoes` | `src/app/app/configuracoes/page.tsx` | Perfil, assistente, canais, silêncio, memória, novo workspace, push, exportar dados, excluir conta | Sessão | Titular |
| `/app/assinatura` | `src/app/app/assinatura/page.tsx` | Plano atual, uso do mês, planos disponíveis, recursos do workspace | Sessão | Titular/workspace |
| `/app/ajuda` | `src/app/app/ajuda/page.tsx` | Guias rápidos e abertura de chamado (com autorização opcional de 72 h) | Sessão (layout) | — |
| `/app/ajuda/pedidos` | `src/app/app/ajuda/pedidos/page.tsx` | "O que posso pedir ao GEMA?" — exemplos ligados a ferramentas reais (`src/server/ai/capabilities.ts`) | Sessão (layout) | — |
| `/app/mais` | `src/app/app/mais/page.tsx` | Menu completo para a navegação mobile | Sessão (layout) | — |
| `/app/crm` **(não commitado)** | `src/app/app/crm/page.tsx` | Pipeline de vendas por estágio, nova oportunidade, estágios | Sessão | `crm` + workspace `business`/`professional` (RLS + UI via `src/app/app/crm/shared.tsx`) |
| `/app/crm/clientes` **(não commitado)** | `src/app/app/crm/clientes/page.tsx` | Clientes e leads, filtro, cadastro | Sessão | `crm` (RLS + UI) |
| `/app/crm/clientes/[id]` **(não commitado)** | `src/app/app/crm/clientes/[id]/page.tsx` | Detalhe do cliente, oportunidades e propostas | Sessão | `crm` read/write/delete (RLS + UI) |
| `/app/crm/propostas/[id]` **(não commitado)** | `src/app/app/crm/propostas/[id]/page.tsx` | Proposta comercial: itens, totais, status | Sessão | `crm` (RLS + UI) |
| `/app/empresa/financeiro` **(não commitado)** | `src/app/app/empresa/financeiro/page.tsx` | Financeiro empresarial: a pagar/receber, baixa, centros de custo, categorias gerenciais, DRE (competência/caixa) | Sessão | `finance` + workspace `business`/`professional` (RLS + UI) |

## Super Admin — `src/app/super-admin/` (layout `src/app/super-admin/layout.tsx`)

Todas exigem `requirePlatformAdmin()`; cada página registra `admin.view` em `audit_logs` (`auditAdminView`, `src/server/admin/queries.ts`). Exibem só metadados agregados.

| Caminho | Arquivo | Propósito | Autenticação |
|---|---|---|---|
| `/super-admin` | `src/app/super-admin/page.tsx` | Visão geral: usuários, workspaces, assinaturas, MRR, custo Gemini, jobs com falha, webhooks rejeitados, dead-letter | Super admin |
| `/super-admin/clientes` | `src/app/super-admin/clientes/page.tsx` | Workspaces: tipo, titular, plano, status, membros, IA do mês, storage | Super admin |
| `/super-admin/planos` | `src/app/super-admin/planos/page.tsx` | Planos (preço, teste, limites, recursos) e cupons | Super admin |
| `/super-admin/integracoes` | `src/app/super-admin/integracoes/page.tsx` | Configuração de cada integração e variáveis ausentes | Super admin |
| `/super-admin/canais` | `src/app/super-admin/canais/page.tsx` | Saúde de Meta/Evolution/Whaileys e contagem de vínculos | Super admin |
| `/super-admin/emails` | `src/app/super-admin/emails/page.tsx` | Provedor primário e status de e-mails (30 dias) | Super admin |
| `/super-admin/automacoes` | `src/app/super-admin/automacoes/page.tsx` | Execuções de automação por modelo/status (30 dias) | Super admin |
| `/super-admin/ia` | `src/app/super-admin/ia/page.tsx` | Custo de IA por agente e roteamento de modelo | Super admin |
| `/super-admin/custos` | `src/app/super-admin/custos/page.tsx` | Receita, custo e margem por plano; clientes em alerta; taxas de custo versionadas | Super admin |
| `/super-admin/monitoramento` | `src/app/super-admin/monitoramento/page.tsx` | Saúde do sistema (banco, fila, outbox, webhooks, IA) e webhooks de 7 dias | Super admin |
| `/super-admin/auditoria` | `src/app/super-admin/auditoria/page.tsx` | Últimos 150 eventos de auditoria | Super admin |
| `/super-admin/financeiro` | `src/app/super-admin/financeiro/page.tsx` | Eventos de cobrança recebidos | Super admin |
| `/super-admin/configuracoes` | `src/app/super-admin/configuracoes/page.tsx` | Feature flags, orientação versionada dos agentes, chamados de suporte | Super admin |

## Lacunas observadas

- `src/app/app/compras/page.tsx` (linha 24) decide `canWriteModule` por `perms.tasks`, mas desde `20261129000004_member_permissions.sql` o banco usa o módulo `shopping`. A UI pode exibir/ocultar edição de forma divergente da RLS.
- Telas que dependem só da RLS (agenda, tarefas, projetos, contatos, documentos, finanças exceto relatórios) não mostram estado "sem permissão": quem não tem o módulo vê lista vazia, sem explicação.
- `/app/automacoes`: a matriz tem o módulo `automations`, mas nenhuma política de `automation_rules` usa `app.can(..., 'automations', ...)` (`supabase/migrations/20261119000005_rls.sql`, linhas 181–187).
- `/app/crm/**` e `/app/empresa/financeiro` não aparecem na navegação (`src/components/app/nav-items.ts`) nem na busca global (`src/server/services/search.ts`): só são alcançáveis pela URL.
- Só existe `error.tsx` em `src/app/app/`; não há `error.tsx` em `src/app/super-admin/` nem `not-found.tsx`/`loading.tsx` próprios.
- Não há tela para pastas/validade de documentos (`20261130000301_document_folders_expiry.sql`) nem para viagens (`20261130000302_trips.sql`), ambas migrations não commitadas.
