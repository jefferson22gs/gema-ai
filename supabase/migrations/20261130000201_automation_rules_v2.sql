-- GEMA AI — AUT-02/AUT-03: construtor genérico gatilho → condições → ações (DSL JSON validado na aplicação),
-- versionamento imutável, execuções idempotentes por (regra, evento), registro de artefatos para anti-loop.
-- O motor de modelos (automation_rules/automation_runs) continua intacto; este é um motor paralelo.

-- Vencimento de documentos (usado pelo gatilho "documento vencendo"). Aditivo e idempotente.
alter table public.documents add column if not exists expires_on date;
create index if not exists documents_expires_idx on public.documents (workspace_id, expires_on)
  where deleted_at is null and expires_on is not null;

create table public.automation_flows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  current_version int not null default 1 check (current_version >= 1),
  trigger_type text not null check (trigger_type in (
    'schedule.daily', 'schedule.weekly', 'transaction.created', 'task.overdue', 'document.expiring',
    'balance.below', 'spending.above_average', 'card.limit_usage', 'goal.reached')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index automation_flows_due_idx on public.automation_flows (next_run_at) where enabled;
create index automation_flows_owner_idx on public.automation_flows (workspace_id, owner_id);

-- Cada edição cria uma versão nova; versões nunca são alteradas nem apagadas pelo cliente.
create table public.automation_flow_versions (
  flow_id uuid not null references public.automation_flows (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  version int not null check (version >= 1),
  definition jsonb not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (flow_id, version)
);

-- Execução registra a versão usada. Idempotência: uma execução por (regra, evento).
create table public.automation_flow_runs (
  id uuid primary key default gen_random_uuid(),
  flow_id uuid not null references public.automation_flows (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  version int not null,
  event_key text not null check (char_length(event_key) between 1 and 200),
  depth int not null default 0 check (depth >= 0),
  status text not null default 'running' check (status in ('running', 'succeeded', 'skipped', 'failed')),
  output jsonb,
  error text,
  -- Relógio lógico da execução (usado nos limites por hora/dia).
  ran_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (flow_id, event_key)
);
create index automation_flow_runs_flow_idx on public.automation_flow_runs (flow_id, ran_at desc);

-- Tudo que uma regra cria fica registrado: base do anti-loop (mesma regra não dispara sobre o que criou;
-- profundidade máxima entre regras encadeadas).
create table public.automation_artifacts (
  id bigint generated always as identity primary key,
  flow_id uuid not null references public.automation_flows (id) on delete cascade,
  run_id uuid not null references public.automation_flow_runs (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  resource_type text not null check (resource_type in ('task', 'reminder', 'notification')),
  resource_id uuid not null,
  depth int not null check (depth >= 1),
  created_at timestamptz not null default now(),
  unique (resource_type, resource_id)
);
create index automation_artifacts_flow_idx on public.automation_artifacts (flow_id);

create trigger automation_flows_updated before update on public.automation_flows for each row execute function app.set_updated_at();

-- A versão corrente precisa existir.
create or replace function app.assert_flow_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.automation_flow_versions v where v.flow_id = new.id and v.version = new.current_version) then
    raise exception 'versão de automação inexistente' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger automation_flows_version_guard before update of current_version on public.automation_flows
  for each row execute function app.assert_flow_version();

-- RLS ------------------------------------------------------------------------------------------
alter table public.automation_flows enable row level security;
alter table public.automation_flow_versions enable row level security;
alter table public.automation_flow_runs enable row level security;
alter table public.automation_artifacts enable row level security;

revoke all on public.automation_flows, public.automation_flow_versions, public.automation_flow_runs, public.automation_artifacts from anon;

create policy automation_flows_read on public.automation_flows for select to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
create policy automation_flows_insert on public.automation_flows for insert to authenticated
  with check (owner_id = auth.uid() and app.is_member(workspace_id, 'member') and app.can(workspace_id, 'automations', 'write'));
create policy automation_flows_update on public.automation_flows for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and app.is_member(workspace_id, 'member') and app.can(workspace_id, 'automations', 'write'));
create policy automation_flows_delete on public.automation_flows for delete to authenticated using (owner_id = auth.uid());
-- Último disparo é do servidor.
revoke update on public.automation_flows from authenticated;
grant update (name, enabled, current_version, trigger_type, next_run_at) on public.automation_flows to authenticated;

create policy automation_flow_versions_read on public.automation_flow_versions for select to authenticated
  using (exists (select 1 from public.automation_flows f where f.id = flow_id and f.owner_id = auth.uid()));
create policy automation_flow_versions_insert on public.automation_flow_versions for insert to authenticated
  with check (
    created_by = auth.uid()
    and exists (select 1 from public.automation_flows f
                where f.id = flow_id and f.owner_id = auth.uid() and f.workspace_id = automation_flow_versions.workspace_id)
  );
revoke update, delete on public.automation_flow_versions from authenticated;

create policy automation_flow_runs_read on public.automation_flow_runs for select to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
revoke insert, update, delete on public.automation_flow_runs from authenticated;

create policy automation_artifacts_read on public.automation_artifacts for select to authenticated
  using (exists (select 1 from public.automation_flows f where f.id = flow_id and f.owner_id = auth.uid()));
revoke insert, update, delete on public.automation_artifacts from authenticated;
