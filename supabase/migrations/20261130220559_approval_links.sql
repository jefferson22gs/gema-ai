-- Aprovação segura em 1 clique (V5 §2–3): pedido sensível (risco 3) feito pelo WhatsApp NÃO é aprovado por "sim"
-- no canal. O sistema gera um link temporário que abre a operação no app; a aprovação exige sessão autenticada do
-- MESMO titular. O link sozinho não autoriza nada: ele só localiza a operação.
--
-- Guarda apenas o hash do token (sha256), nunca o token. Uso único, expiração curta, vínculo a usuário, workspace e
-- execução; o hash dos argumentos já é imutável na execução (guard_approval_args), então o conteúdo aprovado é o
-- mesmo que foi pedido. Aditiva.

alter table public.ai_tool_executions
  add column if not exists requires_app_approval boolean not null default false;

create table if not exists public.approval_links (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references public.ai_tool_executions (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  opened_at timestamptz,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);
create index if not exists approval_links_exec_idx on public.approval_links (execution_id);

alter table public.approval_links enable row level security;
-- Só o próprio titular enxerga os links das suas operações (para a tela de detalhe). Criação e consumo: service_role.
create policy approval_links_owner_read on public.approval_links for select to authenticated
  using (user_id = (select auth.uid()) and app.is_member(workspace_id));
revoke insert, update, delete on public.approval_links from anon, authenticated;
grant select on public.approval_links to authenticated;
grant select, insert, update, delete on public.approval_links to service_role;

-- Ação aprovada no app nunca pode ser "confirmada" pelo canal: trava no banco, além da checagem do serviço.
create or replace function app.guard_app_approval() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.requires_app_approval and old.status = 'awaiting_confirmation' and new.status = 'running'
     and coalesce(current_setting('app.approval_via', true), '') <> 'app' then
    raise exception 'esta ação exige aprovação autenticada no aplicativo' using errcode = '42501';
  end if;
  if old.requires_app_approval and not new.requires_app_approval then
    raise exception 'requires_app_approval não pode ser desligado' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists ai_tool_executions_guard_app_approval on public.ai_tool_executions;
create trigger ai_tool_executions_guard_app_approval before update on public.ai_tool_executions
  for each row execute function app.guard_app_approval();
