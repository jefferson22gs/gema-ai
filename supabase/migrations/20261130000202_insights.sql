-- GEMA AI — INS-01: feed de insights persistido. Cada insight é calculado de forma determinística
-- (motor financeiro) e guarda a origem: regra, cálculo e valores usados (source jsonb).
-- Privado ao titular (user_id) dentro do workspace. Dedupe por (workspace, usuário, tipo, chave do período).

create table public.insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in (
    'low_balance', 'spending_above_average', 'card_limit_usage', 'document_expiring', 'goal_reached', 'recurring_price_change')),
  period_key text not null check (char_length(period_key) between 1 and 120),
  title text not null check (char_length(title) between 1 and 160),
  explanation text not null check (char_length(explanation) between 1 and 1000),
  -- { rule, formula, inputs: {...}, result: {...}, computedAt }
  source jsonb not null,
  confidence numeric(3, 2) not null check (confidence >= 0 and confidence <= 1),
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical', 'positive')),
  status text not null default 'new' check (status in ('new', 'dismissed', 'converted')),
  task_id uuid references public.tasks (id) on delete set null,
  dismissed_at timestamptz,
  converted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, kind, period_key)
);
create index insights_feed_idx on public.insights (workspace_id, user_id, status, created_at desc);
create trigger insights_updated before update on public.insights for each row execute function app.set_updated_at();

alter table public.insights enable row level security;
revoke all on public.insights from anon;

create policy insights_read on public.insights for select to authenticated
  using (user_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
create policy insights_insert on public.insights for insert to authenticated
  with check (user_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
create policy insights_update on public.insights for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
revoke delete on public.insights from authenticated;
-- O cliente só muda o estado (dispensar/converter); conteúdo e origem são imutáveis para ele.
revoke update on public.insights from authenticated;
grant update (status, task_id, dismissed_at, converted_at) on public.insights to authenticated;
