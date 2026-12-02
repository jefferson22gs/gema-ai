-- Owner Control Center (V7): base de dados do novo Super Admin.
-- Aditiva: só cria tabelas/colunas e amplia checks; nenhum dado existente é apagado ou reescrito.
-- Todas as tabelas novas são server-only: RLS ligada, sem política e sem grant para anon/authenticated.
-- O Super Admin acessa via service role, SEMPRE após checar a permissão do papel no servidor (src/server/admin/permissions.ts).

-- 1) Papéis administrativos (separados dos papéis de workspace). super_admin = Owner.
alter table public.platform_admins drop constraint if exists platform_admins_role_check;
alter table public.platform_admins add constraint platform_admins_role_check
  check (role in ('super_admin', 'admin', 'finance', 'support', 'marketing', 'technical', 'auditor'));
alter table public.platform_admins
  add column if not exists status text not null default 'active' check (status in ('active', 'suspended')),
  add column if not exists invited_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

-- O último Owner ativo não pode ser removido, rebaixado nem suspenso.
create or replace function app.guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining int;
begin
  if old.role <> 'super_admin' or old.status <> 'active' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'super_admin' and new.status = 'active' then
    return new;
  end if;
  select count(*) into v_remaining from public.platform_admins
   where role = 'super_admin' and status = 'active' and user_id <> old.user_id;
  if v_remaining = 0 then
    raise exception 'O último Owner não pode ser removido, rebaixado ou suspenso.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists platform_admins_last_owner on public.platform_admins;
create trigger platform_admins_last_owner before update or delete on public.platform_admins
  for each row execute function app.guard_last_owner();

-- Serializa alterações do conjunto de Owners antes de processar qualquer linha.
create or replace function app.lock_owner_changes()
returns trigger language plpgsql set search_path = public as $$
begin
  perform pg_advisory_xact_lock(728143901);
  return null;
end;
$$;
create trigger platform_admins_owner_lock before insert or update or delete on public.platform_admins
  for each statement execute function app.lock_owner_changes();

-- 2) Preferências e progresso de treinamento do administrador.
create table public.admin_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  sidebar_collapsed boolean not null default false,
  favorites text[] not null default '{}',
  tour_progress jsonb not null default '{}'::jsonb,
  academy_progress jsonb not null default '{}'::jsonb,
  welcome_seen_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 3) Central de atenção: estado de tratamento de cada alerta (o alerta em si é calculado a partir de dados reais).
create table public.admin_alert_states (
  alert_key text primary key check (char_length(alert_key) between 3 and 120),
  status text not null check (status in ('open', 'acknowledged', 'resolved', 'ignored')),
  note text check (note is null or char_length(note) <= 500),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 4) Custos do negócio lançados manualmente (fatura real ou estimativa), com câmbio identificado.
create table public.admin_cost_entries (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  provider text not null check (char_length(provider) between 2 and 40),
  nature text not null check (nature in ('estimated', 'billed')),
  amount_cents bigint not null check (amount_cents >= 0),
  currency text not null default 'BRL' check (currency in ('BRL', 'USD')),
  fx_rate_cents int check (fx_rate_cents is null or fx_rate_cents > 0),
  fx_source text check (fx_source is null or char_length(fx_source) <= 80),
  fx_date date,
  note text check (note is null or char_length(note) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (currency = 'BRL' or (fx_rate_cents is not null and fx_date is not null and fx_source is not null))
);
create index admin_cost_entries_month_idx on public.admin_cost_entries (month desc);

-- 5) Cenários salvos do simulador (sempre projeção).
create table public.admin_simulations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  params jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- 6) Histórico versionado de preço (vigência + a quem se aplica). Mudança de preço nunca altera contratos existentes.
create table public.plan_price_versions (
  id bigint generated always as identity primary key,
  plan_id text not null references public.plans (id),
  price_cents bigint not null check (price_cents >= 0),
  effective_from timestamptz not null,
  applies_to text not null default 'new_only' check (applies_to in ('new_only')),
  note text check (note is null or char_length(note) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
insert into public.plan_price_versions (plan_id, price_cents, effective_from, note)
select id, price_cents, created_at, 'Preço inicial registrado na criação do histórico.'
from public.plans where id = 'complete';

-- 7) Assinaturas: cortesia (acesso sem cobrança por prazo) e suspensão administrativa de workspace.
alter table public.subscriptions
  add column if not exists comp_until timestamptz,
  add column if not exists comp_reason text check (comp_reason is null or char_length(comp_reason) <= 300),
  add column if not exists comp_granted_by uuid references auth.users (id) on delete set null;
alter table public.workspaces
  add column if not exists admin_suspended_at timestamptz,
  add column if not exists admin_suspended_reason text check (admin_suspended_reason is null or char_length(admin_suspended_reason) <= 300);

-- Metadados administrativos não podem ser alterados pelo titular via UPDATE de workspace.
create or replace function app.guard_workspace_admin_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and
     (new.admin_suspended_at, new.admin_suspended_reason) is distinct from
     (old.admin_suspended_at, old.admin_suspended_reason) then
    raise exception 'Suspensão só pode ser alterada pela administração.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger workspaces_guard_admin_fields before update on public.workspaces
  for each row execute function app.guard_workspace_admin_fields();

-- Entitlement: suspensão bloqueia recursos pagos (os recursos "core" continuam, para o titular acessar seus dados);
-- cortesia vigente equivale a assinatura ativa.
create or replace function app.entitled(p_workspace uuid, p_feature text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select core from public.plan_features where key = p_feature), false)
      or (
        not exists (select 1 from public.workspaces w where w.id = p_workspace and w.admin_suspended_at is not null)
        and exists (
          select 1 from public.subscriptions s join public.plans p on p.id = s.plan_id
          where s.workspace_id = p_workspace and p_feature = any (p.features)
            and (s.status = 'active'
                 or (s.comp_until is not null and s.comp_until > now())
                 or (s.status = 'trialing' and coalesce(s.trial_ends_at, now() + interval '1 day') > now())
                 or (s.status = 'past_due' and coalesce(s.grace_until, now()) > now()))
        )
      )
$$;
grant execute on function app.entitled(uuid, text) to authenticated, service_role;

-- 8) CMS da landing page: versões (rascunho → publicado → arquivado). Só uma versão publicada por vez.
create table public.site_content_versions (
  id bigint generated always as identity primary key,
  version int not null unique check (version > 0),
  status text not null check (status in ('draft', 'published', 'archived')),
  content jsonb not null,
  note text check (note is null or char_length(note) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references auth.users (id) on delete set null
);
create unique index site_content_one_published on public.site_content_versions ((true)) where status = 'published';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-media', 'site-media', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'video/mp4'])
on conflict (id) do nothing;

-- 9) Templates de e-mail editáveis (sobrepõem o texto padrão do código; HTML sempre gerado pelo layout seguro).
create table public.email_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id text not null check (template_id ~ '^[a-z_]{3,40}$'),
  version int not null check (version > 0),
  subject text not null check (char_length(subject) between 3 and 150),
  body text not null check (char_length(body) between 10 and 5000),
  cta_label text check (cta_label is null or char_length(cta_label) <= 40),
  status text not null check (status in ('draft', 'published', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (template_id, version)
);
create unique index email_template_one_published on public.email_template_versions (template_id) where status = 'published';

-- 10) Automações administrativas do próprio SaaS (separadas das automações privadas dos clientes).
create table public.admin_automation_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 80),
  trigger text not null check (trigger ~ '^[a-z_.]{3,60}$'),
  conditions jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  enabled boolean not null default false,
  version int not null default 1,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.admin_automation_runs (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.admin_automation_rules (id) on delete cascade,
  event_key text not null check (char_length(event_key) between 3 and 200),
  status text not null check (status in ('simulated', 'succeeded', 'failed', 'skipped', 'cancelled')),
  detail text check (detail is null or char_length(detail) <= 500),
  created_at timestamptz not null default now(),
  unique (rule_id, event_key)
);

-- 11) Suporte: prioridade, categoria, responsável, prazos, status ampliados e notas internas.
alter table public.support_cases drop constraint if exists support_cases_status_check;
alter table public.support_cases add constraint support_cases_status_check
  check (status in ('open', 'new', 'in_progress', 'waiting_customer', 'waiting_tech', 'resolved', 'closed'));
alter table public.support_cases
  add column if not exists priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  add column if not exists category text check (category is null or char_length(category) <= 40),
  add column if not exists assignee_id uuid references auth.users (id) on delete set null,
  add column if not exists due_at timestamptz;
create table public.support_case_notes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.support_cases (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create table public.support_quick_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 60),
  body text not null check (char_length(body) between 2 and 2000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- 12) Crescimento: campanhas, afiliados, indicações, atribuição de cadastro e contagem agregada do funil.
create table public.marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  channel text not null check (char_length(channel) between 2 and 40),
  utm_source text check (utm_source is null or utm_source ~ '^[a-z0-9_.-]{1,60}$'),
  utm_medium text check (utm_medium is null or utm_medium ~ '^[a-z0-9_.-]{1,60}$'),
  utm_campaign text check (utm_campaign is null or utm_campaign ~ '^[a-z0-9_.-]{1,80}$'),
  investment_cents bigint not null default 0 check (investment_cents >= 0),
  starts_on date,
  ends_on date,
  status text not null default 'active' check (status in ('draft', 'active', 'paused', 'ended')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create table public.affiliates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,32}$'),
  coupon_code text references public.coupons (code),
  commission_pct numeric(5, 2) not null default 0 check (commission_pct between 0 and 100),
  status text not null default 'active' check (status in ('active', 'paused', 'blocked')),
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates (id) on delete restrict,
  user_id uuid unique references auth.users (id) on delete set null,
  workspace_id uuid references public.workspaces (id) on delete set null,
  status text not null default 'signed_up' check (status in ('signed_up', 'trialing', 'converted', 'cancelled', 'rejected')),
  commission_cents bigint not null default 0 check (commission_cents >= 0),
  payout_status text not null default 'none' check (payout_status in ('none', 'pending_approval', 'approved', 'paid', 'rejected')),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.signup_attributions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  utm_source text check (utm_source is null or char_length(utm_source) <= 60),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 60),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 80),
  utm_content text check (utm_content is null or char_length(utm_content) <= 80),
  utm_term text check (utm_term is null or char_length(utm_term) <= 80),
  ref_code text check (ref_code is null or ref_code ~ '^[A-Z0-9_-]{3,32}$'),
  landing_path text check (landing_path is null or char_length(landing_path) <= 200),
  created_at timestamptz not null default now()
);
-- Contagem agregada e anônima (sem cookie, sem IP, sem identificador): só dia, evento e caminho.
create table public.site_event_counts (
  day date not null,
  event text not null check (event in ('page_view', 'cta_click', 'demo_view', 'signup_started', 'signup_completed')),
  path text not null check (char_length(path) between 1 and 200),
  count bigint not null default 0 check (count >= 0),
  primary key (day, event, path)
);

-- 13) Auditoria somente inclusão: nenhuma alteração ou exclusão, exceto o SET NULL de workspace_id quando um
-- workspace é apagado (ação de chave estrangeira).
create or replace function app.audit_logs_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A trilha de auditoria não pode ser apagada.' using errcode = '42501';
  end if;
  if (new.id, new.actor_id, new.actor_type, new.action, new.resource_type, new.resource_id, new.metadata, new.ip, new.created_at)
       is distinct from
     (old.id, old.actor_id, old.actor_type, old.action, old.resource_type, old.resource_id, old.metadata, old.ip, old.created_at)
     or (new.workspace_id is not null and new.workspace_id is distinct from old.workspace_id) then
    raise exception 'A trilha de auditoria não pode ser alterada.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only before update or delete on public.audit_logs
  for each row execute function app.audit_logs_append_only();

-- Política de 2º fator para administradores: nasce DESLIGADA para não bloquear o Owner antes de cadastrar o TOTP.
insert into public.feature_flags (key, description, enabled)
values ('admin.require_mfa', 'Exigir autenticação em dois fatores (aal2) para entrar no Super Admin.', false)
on conflict (key) do nothing;

-- 14) Server-only: RLS ligada sem política e sem grants para os papéis do cliente.
alter table public.admin_preferences enable row level security;
alter table public.admin_alert_states enable row level security;
alter table public.admin_cost_entries enable row level security;
alter table public.admin_simulations enable row level security;
alter table public.plan_price_versions enable row level security;
alter table public.site_content_versions enable row level security;
alter table public.email_template_versions enable row level security;
alter table public.admin_automation_rules enable row level security;
alter table public.admin_automation_runs enable row level security;
alter table public.support_case_notes enable row level security;
alter table public.support_quick_replies enable row level security;
alter table public.marketing_campaigns enable row level security;
alter table public.affiliates enable row level security;
alter table public.referrals enable row level security;
alter table public.signup_attributions enable row level security;
alter table public.site_event_counts enable row level security;
revoke all on table
  public.admin_preferences, public.admin_alert_states, public.admin_cost_entries, public.admin_simulations,
  public.plan_price_versions, public.site_content_versions, public.email_template_versions,
  public.admin_automation_rules, public.admin_automation_runs, public.support_case_notes, public.support_quick_replies,
  public.marketing_campaigns, public.affiliates, public.referrals, public.signup_attributions, public.site_event_counts
from anon, authenticated;
