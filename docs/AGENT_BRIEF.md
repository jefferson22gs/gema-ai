# Briefing para agentes que implementam itens do backlog do GEMA AI

Leia antes de escrever código. Isto resume as convenções que **já existem** no repositório; siga-as.

## Stack e regras
- Next.js 16 (App Router, Cache Components, `connection()`, `refresh()` de `next/cache`), React 19, TypeScript strict, Tailwind v4.
  Antes de usar uma API do Next, confira `node_modules/next/dist/docs/`.
- Banco: Postgres/Supabase. Toda consulta de usuário passa por `db.asUser(userId, q => ...)` (RLS ativa).
  `db.asService` só em jobs/webhooks/admin, sempre filtrando `workspace_id`. `db.asAnon` só para páginas públicas.
- Serviços em `src/server/services/*.ts` recebem `deps: ServiceDeps` (`{ q, ctx }`) e lançam `DomainError(code, mensagemPtBR)`.
- Dinheiro em centavos (`bigint`/inteiros). Cálculo financeiro só em funções puras determinísticas
  (`src/server/finance/*.ts`), nunca na IA.
- Ferramentas de IA em `src/server/ai/tools.ts` via `defineTool({ name, description, schema (Zod), risk 1–4, agent, requiresConfirmation, describe, execute })`.
  Risco ≥3 exige aprovação; risco 4 nunca executa. Registrar cada ferramenta nova em `docs/AI_TOOLS.md`.
- Nunca inventar dados, credenciais ou resultados. Sem credencial ⇒ a UI mostra "Não configurado". Mock só em teste.

## Migrations
- Arquivo novo em `supabase/migrations/AAAAMMDDNNNNNN_nome.sql`, **somente aditivo**; nunca editar migration existente.
- Toda tabela nova: `alter table ... enable row level security;`, políticas explícitas usando `app.can_read`,
  `app.can_write`, `app.is_member`, `app.can(ws, módulo, ação)`, e `revoke all ... from anon`. Tabelas só do servidor:
  `revoke all ... from authenticated`.
- Atenção: grants de tabela inteira prevalecem sobre revoke de coluna. Para restringir colunas, revogue a tabela e conceda as colunas.
- Prefixe seus arquivos com o timestamp que o orquestrador indicar (para não colidir com outros agentes).

## Testes (obrigatórios no mesmo trabalho)
- Banco/RLS: `tests/db/*.test.ts` com PGlite (`createTestDb`, `createUser`, `asUser`, `asAnon` de `tests/db/harness.ts`;
  `pgliteDatabase(pg)` de `tests/support/pglite-db.ts`). Toda tabela nova ⇒ teste de isolamento (outro usuário/workspace não lê nem escreve).
- PGlite tem uma só conexão: **não** chame `pg.query` dentro de um `db.asUser(...)` aberto (deadlock). Resolva antes.
- Unidade: `tests/unit/*.test.ts`. IA: `tests/ai/*.test.ts` com `ScriptedModel` de `tests/support/fakes.ts`.
- Rodar: `npx vitest run <arquivos>`; tipos: `npx tsc --noEmit`; lint: `npx eslint src tests`.
  Rotas novas precisam de `npx next typegen` antes do `tsc` (tipos `PageProps<"/rota">`).

## UI
- Componentes em `src/components/ui/primitives.tsx` (`Button`, `Card`, `CardHeader`, `CardBody`, `Field`, `Input`, `Select`,
  `Textarea`, `Badge`, `Alert`, `EmptyState`, `PageHeader`, `Skeleton`, `buttonVariants`). Formulário com Server Action:
  `ActionForm` de `src/components/app/action-form.tsx` (`ActionState = { ok?, error?, message? }` de `src/app/app/actions.ts`).
- Server actions: `"use server"`, `requireSession()` + `actorContext(s)` de `src/server/session.ts`, `refresh()` após gravar,
  erros de domínio viram `{ error }` visível (nunca engolir erro com `.catch(() => undefined)`).
- Páginas em `src/app/app/<rota>/page.tsx` com `<Suspense>` + conteúdo async. Estados: carregando, vazio, erro, sem permissão.
- Textos em PT-BR com acentuação correta. Acessibilidade: labels, `aria-*`, foco por teclado.

## Ao terminar
- Não faça commit, push, nem edite `IMPLEMENTATION_STATUS.md`, `CHANGELOG.md`, `EXECUTION_PLAN.md` ou `docs/DB_SCHEMA.md`
  (o orquestrador integra). Edite só os arquivos do seu escopo.
- Rode os testes que você criou + `npx tsc --noEmit` + `npx eslint` nos seus arquivos e informe o resultado real.
- Relate: arquivos criados/alterados, migrations, testes (quantos, passando?), decisões tomadas e o que ficou de fora.
