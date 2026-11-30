-- PAY-01 / SAAS-02. Intenções do painel; efeitos externos exclusivamente no worker.
create table public.payment_operations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  owner_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('charge','subscription','change_plan')),
  title_id uuid references public.biz_titles(id) on delete restrict,
  plan_id text references public.plans(id),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  method text not null check (method in ('PIX','BOLETO')),
  due_date date not null,
  customer_name text not null,
  customer_tax_id text,
  provider_customer_id text,
  provider_payment_id text unique,
  provider_subscription_id text,
  status text not null default 'queued' check (status in ('queued','dispatching','pending','paid','overdue','refunded','cancelled','review','changed')),
  checkout_url text,
  bank_slip_url text,
  pix_payload text,
  last_error text,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create unique index payment_operations_title_once on public.payment_operations(title_id) where kind = 'charge';
create unique index payment_operations_subscription_pending on public.payment_operations(workspace_id)
  where kind in ('subscription','change_plan') and status in ('queued','dispatching','pending','review');
alter table public.payment_operations enable row level security;
revoke all on public.payment_operations from public, anon, authenticated;
grant select (id, workspace_id, owner_id, kind, title_id, plan_id, amount_cents, method, due_date,
  status, checkout_url, bank_slip_url, pix_payload, last_error, created_at) on public.payment_operations to authenticated;
create policy payment_operations_read on public.payment_operations for select to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));

-- Única escrita de cliente. Valor, destino, permissões e idempotência são derivados no banco.
create function public.request_payment_operation(p_workspace uuid, p_kind text, p_title uuid, p_plan text,
  p_method text, p_name text, p_tax_id text, p_confirm boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_amount bigint; v_due date; v_name text; v_tax text; v_sub public.subscriptions%rowtype;
begin
  if auth.uid() is null or p_confirm is distinct from true then raise exception 'Confirmação explícita obrigatória'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text, 1));
  if p_kind = 'charge' then
    if not app.can(p_workspace,'finance','write') or not app.is_business_workspace(p_workspace)
       or not app.entitled(p_workspace,'billing_charges') then raise exception 'Sem permissão para cobrar'; end if;
    select id into v_id from payment_operations where workspace_id=p_workspace and title_id=p_title;
    if v_id is not null then return v_id; end if;
    select t.amount_cents-t.paid_cents, t.due_date, a.name, a.tax_id into v_amount,v_due,v_name,v_tax
      from biz_titles t join crm_accounts a on a.id=t.crm_account_id and a.workspace_id=t.workspace_id
      where t.id=p_title and t.workspace_id=p_workspace and t.kind='receivable' and t.status in ('open','partial')
        and a.archived_at is null for update of t;
    if v_amount is null or v_amount <= 0 or v_tax is null then raise exception 'Título a receber precisa de cliente CRM com CPF/CNPJ'; end if;
  elsif p_kind in ('subscription','change_plan') then
    if not app.is_member(p_workspace,'owner') then raise exception 'Somente o titular pode alterar a assinatura'; end if;
    select * into v_sub from subscriptions where workspace_id=p_workspace for update;
    if p_kind='subscription' and v_sub.provider_subscription_id is not null then raise exception 'Assinatura já vinculada'; end if;
    if p_kind='change_plan' and (v_sub.provider is distinct from 'asaas' or v_sub.provider_subscription_id is null) then raise exception 'Assinatura Asaas não encontrada'; end if;
    select p.price_cents into v_amount from plans p join workspaces w on w.id=p_workspace
      where p.id=p_plan and p.active and p.is_public and w.kind=any(p.workspace_kinds);
    if v_amount is null or v_amount<=0 then raise exception 'Plano indisponível'; end if;
    v_due := current_date;
    v_name := btrim(p_name); v_tax := p_tax_id;
    if p_kind='subscription' and (v_name is null or v_tax is null or char_length(v_name) not between 2 and 160 or v_tax !~ '^([0-9]{11}|[0-9]{14})$') then raise exception 'Pagador inválido'; end if;
    if exists(select 1 from payment_operations where workspace_id=p_workspace and kind in ('subscription','change_plan') and status in ('queued','dispatching','pending','review')) then
      raise exception 'Há uma solicitação pendente; confira antes de repetir';
    end if;
  else raise exception 'Operação inválida'; end if;
  if p_method not in ('PIX','BOLETO') then raise exception 'Forma de pagamento inválida'; end if;
  insert into payment_operations(workspace_id,owner_id,kind,title_id,plan_id,amount_cents,method,due_date,customer_name,customer_tax_id)
    values(p_workspace,auth.uid(),p_kind,case when p_kind='charge' then p_title end,case when p_kind<>'charge' then p_plan end,
      v_amount,case when p_kind='charge' then p_method else 'BOLETO' end,v_due,coalesce(v_name,''),v_tax) returning id into v_id;
  insert into system_jobs(kind,payload,dedupe_key,max_attempts)
    values('payments.execute',jsonb_build_object('workspaceId',p_workspace,'operationId',v_id),'payment:'||v_id,3);
  return v_id;
end $$;
revoke all on function public.request_payment_operation(uuid,text,uuid,text,text,text,text,boolean) from public,anon;
grant execute on function public.request_payment_operation(uuid,text,uuid,text,text,text,text,boolean) to authenticated;

-- Ponte service-only para a baixa existente de seis argumentos. O titular é resolvido no banco;
-- claims são restauradas após a chamada. Nenhum usuário escolhe o ator do webhook.
create function public.biz_register_payment(p_workspace uuid, p_title uuid, p_amount bigint, p_paid_on date,
  p_method text, p_note text, p_idempotency_key text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_t public.biz_titles%rowtype; v_id uuid; v_owner uuid; v_claims text;
begin
  select * into v_t from biz_titles where id=p_title and workspace_id=p_workspace for update;
  if v_t.id is null or v_t.kind<>'receivable' then raise exception 'Título não encontrado'; end if;
  select user_id into v_owner from workspace_members where workspace_id=p_workspace and role='owner' limit 1;
  if v_owner is null then raise exception 'Titular indisponível para conciliação'; end if;
  v_claims := current_setting('request.jwt.claims',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner,'role','authenticated')::text,true);
  select payment_id into v_id from public.biz_register_payment(p_title,p_amount,p_paid_on,p_method,p_note,p_idempotency_key);
  perform set_config('request.jwt.claims',coalesce(v_claims,''),true);
  insert into audit_logs(workspace_id,actor_type,action,resource_type,resource_id)
    values(p_workspace,'webhook','payment.settled','biz_title',p_title::text);
  return v_id;
end $$;
revoke all on function public.biz_register_payment(uuid,uuid,bigint,date,text,text,text) from public,anon,authenticated;
grant execute on function public.biz_register_payment(uuid,uuid,bigint,date,text,text,text) to service_role;
grant execute on function app.biz_refresh_title(uuid) to service_role;

alter table public.subscriptions add column asaas_last_paid_on date;
-- O cursor não substitui current_period_end (fim do período efetivamente pago).
