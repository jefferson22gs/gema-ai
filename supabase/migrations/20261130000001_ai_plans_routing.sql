-- GEMA AI — Planos multi-etapa (AI-05) e roteamento de modelo/custo por agente (AI-07).

-- AI-07: uso de IA identifica agente e o tipo de tarefa; custo agregado por agente no Super Admin.
alter table public.ai_usage
  add column if not exists agent text,
  add column if not exists task_kind text,
  add column if not exists plan_id uuid;
create index if not exists ai_usage_agent_month_idx on public.ai_usage (agent, created_at desc);

-- Roteamento configurável: qual modelo atende cada agente/tarefa (sem modelo fixo no código além do padrão).
create table public.ai_model_routes (
  id bigint generated always as identity primary key,
  agent text not null default '*',
  task_kind text not null default '*' check (task_kind in ('*', 'chat', 'multimodal', 'copilot', 'extraction', 'summary')),
  model text not null check (model ~ '^[a-z0-9][a-z0-9.\-]{2,60}$'),
  input_price_per_mtok numeric(10, 4) check (input_price_per_mtok is null or input_price_per_mtok >= 0),
  output_price_per_mtok numeric(10, 4) check (output_price_per_mtok is null or output_price_per_mtok >= 0),
  active boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (agent, task_kind)
);
alter table public.ai_model_routes enable row level security;
revoke all on public.ai_model_routes from authenticated, anon;

-- AI-05: plano de execução para pedidos compostos (várias ações numa mensagem).
create table public.execution_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  message_id uuid references public.messages (id) on delete set null,
  agent text not null,
  request_text text not null check (char_length(request_text) <= 4000),
  status text not null default 'running' check (status in ('running', 'awaiting_confirmation', 'completed', 'partial', 'failed', 'cancelled')),
  trace_id text not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index execution_plans_owner_idx on public.execution_plans (workspace_id, owner_id, created_at desc);

create table public.execution_plan_steps (
  plan_id uuid not null references public.execution_plans (id) on delete cascade,
  position int not null check (position between 0 and 49),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  tool_name text not null,
  -- Passo que precisa de outro concluído antes (ex.: criar tarefa no projeto recém-criado).
  depends_on int check (depends_on is null or depends_on >= 0),
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed', 'awaiting_confirmation', 'skipped', 'cancelled')),
  execution_id uuid references public.ai_tool_executions (id) on delete set null,
  message text,
  started_at timestamptz,
  finished_at timestamptz,
  primary key (plan_id, position),
  check (depends_on is null or depends_on < position)
);

alter table public.execution_plans enable row level security;
alter table public.execution_plan_steps enable row level security;
create policy execution_plans_owner_read on public.execution_plans for select to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
create policy execution_plan_steps_owner_read on public.execution_plan_steps for select to authenticated
  using (exists (select 1 from public.execution_plans p where p.id = plan_id and p.owner_id = auth.uid()));
-- Escrita só pelo servidor (orquestrador); o titular cancela pela função abaixo.
revoke insert, update, delete on public.execution_plans, public.execution_plan_steps from authenticated;
revoke all on public.execution_plans, public.execution_plan_steps from anon;

-- Cancelamento pelo titular: passos pendentes/aguardando viram cancelados; o que já executou fica registrado.
create or replace function public.cancel_execution_plan(p_plan uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if not exists (select 1 from public.execution_plans where id = p_plan and owner_id = auth.uid() and status in ('running', 'awaiting_confirmation')) then
    return 0;
  end if;
  update public.execution_plan_steps set status = 'cancelled', finished_at = now()
  where plan_id = p_plan and status in ('pending', 'awaiting_confirmation');
  get diagnostics v_n = row_count;
  update public.ai_tool_executions e set status = 'cancelled'
  from public.execution_plan_steps s
  where s.plan_id = p_plan and s.execution_id = e.id and e.status = 'awaiting_confirmation';
  update public.execution_plans set status = 'cancelled', finished_at = now() where id = p_plan;
  return v_n;
end;
$$;
grant execute on function public.cancel_execution_plan(uuid) to authenticated;
