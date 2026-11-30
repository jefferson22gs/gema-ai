-- GEMA AI — Financeiro empresarial (BIZ-02): contas a pagar/receber, baixas (parciais/totais), centros de custo,
-- categorias gerenciais (grupo da DRE). Só em workspaces 'business' ou 'professional'.
-- Permissões pelo módulo 'finance' (app.can): ler = finance.read, lançar/baixar = finance.write, excluir = finance.delete.
-- Tabelas separadas do financeiro pessoal (transactions): nada aqui dá acesso a lançamentos privados de outros membros.
-- Saldo e status do título são mantidos pelo banco (baixa só pela função biz_register_payment, com bloqueio);
-- a DRE (competência × caixa) é calculada em src/server/finance/dre.ts.

-- ---------------------------------------------------------------- Centros de custo e categorias

create table public.biz_cost_centers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  code text check (code is null or char_length(code) <= 20),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index biz_cost_centers_ws_name_uidx on public.biz_cost_centers (workspace_id, lower(btrim(name))) where archived_at is null;
create trigger biz_cost_centers_updated before update on public.biz_cost_centers for each row execute function app.set_updated_at();

create table public.biz_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- Grupo da DRE gerencial (mesmos valores de src/server/finance/dre.ts).
  dre_group text not null check (dre_group in ('gross_revenue', 'financial_income', 'deduction', 'cost', 'operating_expense', 'financial_expense')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index biz_categories_ws_name_uidx on public.biz_categories (workspace_id, lower(btrim(name)), dre_group) where archived_at is null;
create trigger biz_categories_updated before update on public.biz_categories for each row execute function app.set_updated_at();

-- Plano gerencial mínimo (taxonomia, sem valores): o workspace edita, arquiva ou cria as próprias.
create or replace function app.biz_seed_categories(p_workspace uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.biz_categories (workspace_id, name, dre_group)
  select p_workspace, c.name, c.grp
  from (values ('Vendas de produtos e serviços', 'gross_revenue'), ('Impostos sobre vendas', 'deduction'),
               ('Custo dos produtos e serviços', 'cost'), ('Pessoal', 'operating_expense'), ('Ocupação e utilidades', 'operating_expense'),
               ('Marketing e vendas', 'operating_expense'), ('Administrativo', 'operating_expense'),
               ('Rendimentos financeiros', 'financial_income'), ('Juros e tarifas bancárias', 'financial_expense')) as c(name, grp)
  where not exists (select 1 from public.biz_categories x where x.workspace_id = p_workspace)
$$;
revoke all on function app.biz_seed_categories(uuid) from public, anon, authenticated;

create or replace function app.biz_seed_on_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform app.biz_seed_categories(new.id);
  return new;
end;
$$;
create trigger workspaces_biz_seed after insert on public.workspaces
  for each row when (new.kind in ('business', 'professional')) execute function app.biz_seed_on_workspace();

select app.biz_seed_categories(w.id) from public.workspaces w where w.kind in ('business', 'professional') and w.deleted_at is null;

-- ---------------------------------------------------------------- Títulos

create table public.biz_titles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('payable', 'receivable')),
  description text not null check (char_length(btrim(description)) between 1 and 200),
  -- Fornecedor (a pagar) ou cliente (a receber); vínculo opcional com cliente do CRM.
  counterparty_name text check (counterparty_name is null or char_length(counterparty_name) <= 160),
  crm_account_id uuid references public.crm_accounts (id) on delete set null,
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  competence_date date not null,
  due_date date not null,
  category_id uuid references public.biz_categories (id) on delete set null,
  cost_center_id uuid references public.biz_cost_centers (id) on delete set null,
  document_ref text check (document_ref is null or char_length(document_ref) <= 60),
  notes text check (notes is null or char_length(notes) <= 2000),
  -- Mantidos pelo banco (baixas não estornadas).
  paid_cents bigint not null default 0 check (paid_cents >= 0),
  status text not null default 'open' check (status in ('open', 'partial', 'paid', 'cancelled')),
  last_paid_on date,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 300),
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid_cents <= amount_cents),
  unique (workspace_id, idempotency_key)
);
create index biz_titles_ws_due_idx on public.biz_titles (workspace_id, kind, due_date) where status in ('open', 'partial');
create index biz_titles_ws_comp_idx on public.biz_titles (workspace_id, competence_date);
create trigger biz_titles_updated before update on public.biz_titles for each row execute function app.set_updated_at();

create table public.biz_title_payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title_id uuid not null references public.biz_titles (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  paid_on date not null,
  method text check (method is null or method in ('pix', 'boleto', 'transfer', 'card', 'cash', 'other')),
  note text check (note is null or char_length(note) <= 200),
  reversed_at timestamptz,
  reversed_by uuid references auth.users (id) on delete set null,
  idempotency_key text,
  created_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key)
);
create index biz_title_payments_title_idx on public.biz_title_payments (title_id);
create index biz_title_payments_ws_paid_idx on public.biz_title_payments (workspace_id, paid_on) where reversed_at is null;

-- Recalcula saldo/status a partir das baixas (fonte única de verdade).
create or replace function app.biz_refresh_title(p_title uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.biz_titles t set
    paid_cents = s.paid,
    last_paid_on = s.last_on,
    status = case when t.status = 'cancelled' then 'cancelled' when s.paid <= 0 then 'open' when s.paid >= t.amount_cents then 'paid' else 'partial' end
  from (select coalesce(sum(p.amount_cents), 0) as paid, max(p.paid_on) as last_on
        from public.biz_title_payments p where p.title_id = p_title and p.reversed_at is null) s
  where t.id = p_title;
end;
$$;
revoke all on function app.biz_refresh_title(uuid) from public, anon, authenticated;

create or replace function app.biz_title_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.paid_cents := 0;
    new.status := 'open';
    new.last_paid_on := null;
    new.cancelled_at := null;
  else
    if new.workspace_id <> old.workspace_id or new.kind <> old.kind then raise exception 'Workspace e tipo do título não mudam' using errcode = '22023'; end if;
    new.created_by := old.created_by;
    if old.status = 'cancelled' and (new.amount_cents <> old.amount_cents or new.competence_date <> old.competence_date) then
      raise exception 'Título cancelado não pode ser alterado' using errcode = '22023';
    end if;
    if new.amount_cents < old.paid_cents then raise exception 'O valor não pode ficar abaixo do que já foi pago' using errcode = '22023'; end if;
    if new.status <> 'cancelled' and new.amount_cents <> old.amount_cents then
      new.status := case when new.paid_cents <= 0 then 'open' when new.paid_cents >= new.amount_cents then 'paid' else 'partial' end;
    end if;
  end if;
  if new.category_id is not null and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) and not exists (
    select 1 from public.biz_categories c where c.id = new.category_id and c.workspace_id = new.workspace_id
      and (c.dre_group in ('gross_revenue', 'financial_income')) = (new.kind = 'receivable')
  ) then raise exception 'Categoria inválida para este título' using errcode = '22023'; end if;
  if new.cost_center_id is not null and (tg_op = 'INSERT' or new.cost_center_id is distinct from old.cost_center_id) and not exists (
    select 1 from public.biz_cost_centers c where c.id = new.cost_center_id and c.workspace_id = new.workspace_id
  ) then raise exception 'Centro de custo inválido' using errcode = '22023'; end if;
  if new.crm_account_id is not null and (tg_op = 'INSERT' or new.crm_account_id is distinct from old.crm_account_id) and not exists (
    select 1 from public.crm_accounts a where a.id = new.crm_account_id and a.workspace_id = new.workspace_id
  ) then raise exception 'Cliente vinculado inválido' using errcode = '22023'; end if;
  return new;
end;
$$;
create trigger biz_titles_guard before insert or update on public.biz_titles for each row execute function app.biz_title_guard();

-- Baixa parcial ou total (sem valor = quita o saldo). Bloqueia o título para evitar baixa em dobro concorrente.
create or replace function public.biz_register_payment(
  p_title uuid, p_amount bigint, p_paid_on date, p_method text, p_note text, p_idempotency_key text
)
returns table (payment_id uuid, status text, paid_cents bigint, open_cents bigint, created boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_t public.biz_titles%rowtype;
  v_amount bigint;
  v_id uuid;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select * into v_t from public.biz_titles t where t.id = p_title for update;
  if v_t.id is null or not app.can(v_t.workspace_id, 'finance', 'read') then raise exception 'Título não encontrado' using errcode = 'P0002'; end if;
  if not app.can(v_t.workspace_id, 'finance', 'write') then raise exception 'Sem permissão para baixar títulos' using errcode = '42501'; end if;
  if p_idempotency_key is not null then
    select p.id into v_id from public.biz_title_payments p where p.workspace_id = v_t.workspace_id and p.idempotency_key = p_idempotency_key;
    if v_id is not null then
      return query select v_id, v_t.status, v_t.paid_cents, v_t.amount_cents - v_t.paid_cents, false;
      return;
    end if;
  end if;
  if v_t.status = 'cancelled' then raise exception 'Título cancelado não recebe baixa' using errcode = '22023'; end if;
  if v_t.paid_cents >= v_t.amount_cents then raise exception 'Título já quitado' using errcode = '22023'; end if;
  v_amount := coalesce(p_amount, v_t.amount_cents - v_t.paid_cents);
  if v_amount <= 0 then raise exception 'Valor da baixa inválido' using errcode = '22023'; end if;
  if v_amount > v_t.amount_cents - v_t.paid_cents then raise exception 'A baixa não pode ser maior que o saldo em aberto' using errcode = '22023'; end if;
  if p_paid_on is null then raise exception 'Informe a data do pagamento' using errcode = '22023'; end if;

  insert into public.biz_title_payments (workspace_id, title_id, created_by, amount_cents, paid_on, method, note, idempotency_key)
  values (v_t.workspace_id, v_t.id, v_uid, v_amount, p_paid_on, p_method, nullif(btrim(coalesce(p_note, '')), ''), p_idempotency_key)
  returning id into v_id;
  perform app.biz_refresh_title(v_t.id);
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_t.workspace_id, v_uid, 'biz.title.payment', 'biz_title', v_t.id::text, jsonb_build_object('paymentId', v_id, 'amountCents', v_amount));
  return query select v_id, t.status, t.paid_cents, t.amount_cents - t.paid_cents, true from public.biz_titles t where t.id = v_t.id;
end;
$$;
revoke all on function public.biz_register_payment(uuid, bigint, date, text, text, text) from public, anon;
grant execute on function public.biz_register_payment(uuid, bigint, date, text, text, text) to authenticated;

-- Estorno de baixa (não apaga: marca como estornada e reabre o saldo).
create or replace function public.biz_reverse_payment(p_payment uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_p public.biz_title_payments%rowtype;
  v_status text;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select * into v_p from public.biz_title_payments p where p.id = p_payment;
  if v_p.id is null or not app.can(v_p.workspace_id, 'finance', 'read') then raise exception 'Baixa não encontrada' using errcode = 'P0002'; end if;
  if not app.can(v_p.workspace_id, 'finance', 'write') then raise exception 'Sem permissão para estornar baixas' using errcode = '42501'; end if;
  perform 1 from public.biz_titles t where t.id = v_p.title_id for update;
  if v_p.reversed_at is not null then raise exception 'Baixa já estornada' using errcode = '22023'; end if;
  update public.biz_title_payments set reversed_at = now(), reversed_by = v_uid where id = v_p.id;
  perform app.biz_refresh_title(v_p.title_id);
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_p.workspace_id, v_uid, 'biz.title.payment_reversed', 'biz_title', v_p.title_id::text, jsonb_build_object('paymentId', v_p.id));
  select t.status into v_status from public.biz_titles t where t.id = v_p.title_id;
  return v_status;
end;
$$;
revoke all on function public.biz_reverse_payment(uuid) from public, anon;
grant execute on function public.biz_reverse_payment(uuid) to authenticated;

-- Cancelamento: só sem baixas ativas (estorne antes). Cancelado sai da DRE nos dois regimes.
create or replace function public.biz_cancel_title(p_title uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_t public.biz_titles%rowtype;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select * into v_t from public.biz_titles t where t.id = p_title for update;
  if v_t.id is null or not app.can(v_t.workspace_id, 'finance', 'read') then raise exception 'Título não encontrado' using errcode = 'P0002'; end if;
  if not app.can(v_t.workspace_id, 'finance', 'write') then raise exception 'Sem permissão para cancelar títulos' using errcode = '42501'; end if;
  if v_t.status = 'cancelled' then return; end if;
  if v_t.paid_cents > 0 then raise exception 'Estorne as baixas antes de cancelar o título' using errcode = '22023'; end if;
  update public.biz_titles set status = 'cancelled', cancelled_at = now(), cancel_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = v_t.id;
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id)
  values (v_t.workspace_id, v_uid, 'biz.title.cancelled', 'biz_title', v_t.id::text);
end;
$$;
revoke all on function public.biz_cancel_title(uuid, text) from public, anon;
grant execute on function public.biz_cancel_title(uuid, text) to authenticated;

-- ---------------------------------------------------------------- RLS

alter table public.biz_cost_centers enable row level security;
alter table public.biz_categories enable row level security;
alter table public.biz_titles enable row level security;
alter table public.biz_title_payments enable row level security;

create policy biz_cost_centers_read on public.biz_cost_centers for select to authenticated using (app.can(workspace_id, 'finance', 'read'));
create policy biz_cost_centers_insert on public.biz_cost_centers for insert to authenticated
  with check (app.can(workspace_id, 'finance', 'write') and app.is_business_workspace(workspace_id));
create policy biz_cost_centers_update on public.biz_cost_centers for update to authenticated
  using (app.can(workspace_id, 'finance', 'write')) with check (app.can(workspace_id, 'finance', 'write'));
create policy biz_cost_centers_delete on public.biz_cost_centers for delete to authenticated using (app.can(workspace_id, 'finance', 'delete'));

create policy biz_categories_read on public.biz_categories for select to authenticated using (app.can(workspace_id, 'finance', 'read'));
create policy biz_categories_insert on public.biz_categories for insert to authenticated
  with check (app.can(workspace_id, 'finance', 'write') and app.is_business_workspace(workspace_id));
create policy biz_categories_update on public.biz_categories for update to authenticated
  using (app.can(workspace_id, 'finance', 'write')) with check (app.can(workspace_id, 'finance', 'write'));
create policy biz_categories_delete on public.biz_categories for delete to authenticated using (app.can(workspace_id, 'finance', 'delete'));

create policy biz_titles_read on public.biz_titles for select to authenticated using (app.can(workspace_id, 'finance', 'read'));
create policy biz_titles_insert on public.biz_titles for insert to authenticated
  with check (app.can(workspace_id, 'finance', 'write') and app.is_business_workspace(workspace_id));
create policy biz_titles_update on public.biz_titles for update to authenticated
  using (app.can(workspace_id, 'finance', 'write')) with check (app.can(workspace_id, 'finance', 'write'));
create policy biz_titles_delete on public.biz_titles for delete to authenticated
  using (app.can(workspace_id, 'finance', 'delete') and paid_cents = 0);
-- Saldo/status/cancelamento só pelas funções; o cliente edita os dados descritivos.
revoke update on public.biz_titles from authenticated;
grant update (description, counterparty_name, crm_account_id, amount_cents, competence_date, due_date, category_id, cost_center_id, document_ref, notes)
  on public.biz_titles to authenticated;

create policy biz_title_payments_read on public.biz_title_payments for select to authenticated using (app.can(workspace_id, 'finance', 'read'));
revoke insert, update, delete on public.biz_title_payments from authenticated;

revoke all on public.biz_cost_centers, public.biz_categories, public.biz_titles, public.biz_title_payments from anon;
