-- GEMA AI — Super Admin: feature flags com efeito real, orientação de agentes versionada e health (ADM-01).

alter table public.feature_flags add column if not exists updated_by uuid references auth.users (id) on delete set null;
alter table public.feature_flags add column if not exists updated_at timestamptz not null default now();

insert into public.feature_flags (key, description, enabled) values
  ('ai.plans', 'Pedidos com várias ações viram plano rastreável (AI-05).', true),
  ('ai.model_routing', 'Modelo escolhido por agente/tarefa conforme rotas do Super Admin (AI-07).', true),
  ('public.booking', 'Páginas públicas de agendamento aceitam novas reservas.', true),
  ('signup.open', 'Cadastro de novas contas aberto.', true)
on conflict (key) do nothing;

-- Orientações adicionais por agente, versionadas. Só a versão ativa entra no prompt; nunca substitui as regras
-- de segurança fixas do sistema (são acrescentadas depois delas).
create table public.agent_prompt_versions (
  id bigint generated always as identity primary key,
  agent text not null check (agent ~ '^[a-z_]{3,30}$'),
  version int not null check (version > 0),
  instructions text not null check (char_length(btrim(instructions)) between 1 and 2000),
  active boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (agent, version)
);
create unique index agent_prompt_versions_active_uidx on public.agent_prompt_versions (agent) where active;
alter table public.agent_prompt_versions enable row level security;
revoke all on public.agent_prompt_versions from authenticated, anon;
