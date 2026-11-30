-- GEMA AI — Custos de provedores configuráveis (SAAS-03). Linha única de configuração vigente + histórico.
-- Valores iniciais são ESTIMATIVAS a confirmar com faturas reais dos provedores (ver docs/COSTS.md).
create table public.provider_cost_rates (
  id bigint generated always as identity primary key,
  usd_brl_cents int not null check (usd_brl_cents > 0),
  per_email_cents numeric(10, 4) not null check (per_email_cents >= 0),
  per_whatsapp_message_cents numeric(10, 4) not null check (per_whatsapp_message_cents >= 0),
  per_bank_connection_month_cents numeric(10, 2) not null check (per_bank_connection_month_cents >= 0),
  per_gb_storage_month_cents numeric(10, 2) not null check (per_gb_storage_month_cents >= 0),
  fixed_per_workspace_month_cents numeric(10, 2) not null check (fixed_per_workspace_month_cents >= 0),
  payment_fee_pct numeric(5, 2) not null check (payment_fee_pct between 0 and 100),
  payment_fee_fixed_cents numeric(10, 2) not null check (payment_fee_fixed_cents >= 0),
  min_margin_pct numeric(5, 2) not null default 40 check (min_margin_pct between -100 and 100),
  max_ai_share_pct numeric(5, 2) not null default 60 check (max_ai_share_pct between 0 and 100),
  note text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.provider_cost_rates enable row level security;
revoke all on public.provider_cost_rates from authenticated, anon;

insert into public.provider_cost_rates (usd_brl_cents, per_email_cents, per_whatsapp_message_cents, per_bank_connection_month_cents,
  per_gb_storage_month_cents, fixed_per_workspace_month_cents, payment_fee_pct, payment_fee_fixed_cents, note)
values (550, 0.5, 0, 0, 12, 0, 0, 0, 'Estimativa inicial: confirmar com faturas reais (WhatsApp e Open Finance dependem do contrato).');
