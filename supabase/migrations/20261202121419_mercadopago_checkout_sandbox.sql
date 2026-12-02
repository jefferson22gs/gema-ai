-- Ensaio de assinatura separado da cobrança vigente. Resultados de teste não liberam acesso pago.
create table public.mp_test_checkouts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  price_cents bigint not null check (price_cents > 0),
  provider_id text unique,
  checkout_url text,
  verified_payment_id text unique,
  created_at timestamptz not null default now()
);
alter table public.mp_test_checkouts enable row level security;
revoke all on public.mp_test_checkouts from public, anon, authenticated;
grant select, insert, update on public.mp_test_checkouts to service_role;
