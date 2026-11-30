-- GEMA AI — CRM empresarial (BIZ-01): clientes/leads, pipeline com estágios configuráveis, oportunidades e propostas.
-- Só em workspaces 'business' ou 'professional'. Permissões pelo módulo 'crm' (app.can): ler = crm.read,
-- criar/editar/mover = crm.write, excluir = crm.delete. Dados do CRM são do workspace (não pessoais).
-- Clientes são uma tabela própria (crm_accounts) com vínculo opcional a um contato da agenda (contacts):
-- contatos são pessoais/privados por padrão e regidos pelo módulo 'contacts'; o CRM é compartilhado pela equipe.
-- Totais de proposta: calculados aqui com a MESMA fórmula de src/server/finance/proposal.ts (centavos, quantidade em milésimos).

-- Visualizador passa a consultar o CRM (somente leitura), como já consulta finanças/agenda/tarefas.
insert into public.role_permissions (role, module, action) values ('viewer', 'crm', 'read') on conflict do nothing;

create or replace function app.is_business_workspace(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.workspaces w where w.id = p_workspace and w.kind in ('business', 'professional') and w.deleted_at is null)
$$;
grant execute on function app.is_business_workspace(uuid) to authenticated;

-- ---------------------------------------------------------------- Estágios do pipeline

create table public.crm_stages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  position int not null default 0 check (position between 0 and 1000),
  outcome text not null default 'open' check (outcome in ('open', 'won', 'lost')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index crm_stages_ws_name_uidx on public.crm_stages (workspace_id, lower(btrim(name))) where archived_at is null;
create index crm_stages_ws_idx on public.crm_stages (workspace_id, position);
create trigger crm_stages_updated before update on public.crm_stages for each row execute function app.set_updated_at();

create or replace function app.crm_seed_stages(p_workspace uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.crm_stages (workspace_id, name, position, outcome)
  select p_workspace, s.name, s.position, s.outcome
  from (values ('Novo', 10, 'open'), ('Qualificado', 20, 'open'), ('Proposta', 30, 'open'),
               ('Negociação', 40, 'open'), ('Ganho', 50, 'won'), ('Perdido', 60, 'lost')) as s(name, position, outcome)
  where not exists (select 1 from public.crm_stages x where x.workspace_id = p_workspace)
$$;
revoke all on function app.crm_seed_stages(uuid) from public, anon, authenticated;

create or replace function app.crm_seed_on_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform app.crm_seed_stages(new.id);
  return new;
end;
$$;
create trigger workspaces_crm_seed after insert on public.workspaces
  for each row when (new.kind in ('business', 'professional')) execute function app.crm_seed_on_workspace();

-- Workspaces empresariais já existentes recebem o pipeline padrão.
select app.crm_seed_stages(w.id) from public.workspaces w where w.kind in ('business', 'professional') and w.deleted_at is null;

-- ---------------------------------------------------------------- Clientes e leads

create table public.crm_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'lead' check (kind in ('lead', 'customer')),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  company text check (company is null or char_length(company) <= 160),
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- CPF/CNPJ só dígitos (11 ou 14); validação de dígito verificador fica no servidor.
  tax_id text check (tax_id is null or tax_id ~ '^([0-9]{11}|[0-9]{14})$'),
  source text check (source is null or char_length(source) <= 60),
  notes text check (notes is null or char_length(notes) <= 4000),
  -- Vínculo opcional com um contato da agenda (mesmo workspace).
  contact_id uuid references public.contacts (id) on delete set null,
  -- Responsável pela conta (membro do workspace).
  responsible_id uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_accounts_ws_idx on public.crm_accounts (workspace_id, name) where archived_at is null;
create unique index crm_accounts_ws_tax_uidx on public.crm_accounts (workspace_id, tax_id) where tax_id is not null and archived_at is null;
create trigger crm_accounts_updated before update on public.crm_accounts for each row execute function app.set_updated_at();

create or replace function app.crm_account_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    if new.workspace_id <> old.workspace_id then raise exception 'Não é possível mover o cliente de workspace' using errcode = '22023'; end if;
    new.created_by := old.created_by;
  end if;
  if new.contact_id is not null and (tg_op = 'INSERT' or new.contact_id is distinct from old.contact_id) and not exists (
    select 1 from public.contacts c where c.id = new.contact_id and c.workspace_id = new.workspace_id and c.deleted_at is null
  ) then raise exception 'Contato vinculado inválido' using errcode = '22023'; end if;
  if new.responsible_id is not null and not exists (
    select 1 from public.workspace_members m where m.workspace_id = new.workspace_id and m.user_id = new.responsible_id
  ) then raise exception 'Responsável não é membro do workspace' using errcode = '22023'; end if;
  return new;
end;
$$;
create trigger crm_accounts_guard before insert or update on public.crm_accounts for each row execute function app.crm_account_guard();

-- ---------------------------------------------------------------- Oportunidades

create table public.crm_opportunities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid not null references public.crm_accounts (id) on delete cascade,
  stage_id uuid not null references public.crm_stages (id) on delete restrict,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  amount_cents bigint not null default 0 check (amount_cents >= 0 and amount_cents <= 100000000000),
  expected_close_on date,
  assignee_id uuid references auth.users (id) on delete set null,
  lost_reason text check (lost_reason is null or char_length(lost_reason) <= 500),
  notes text check (notes is null or char_length(notes) <= 4000),
  -- Preenchido pelo gatilho ao entrar em estágio ganho/perdido; limpo ao reabrir.
  closed_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_opportunities_ws_stage_idx on public.crm_opportunities (workspace_id, stage_id) where archived_at is null;
create index crm_opportunities_account_idx on public.crm_opportunities (account_id);
create trigger crm_opportunities_updated before update on public.crm_opportunities for each row execute function app.set_updated_at();

-- Histórico de mudanças de estágio (gravado só pelo gatilho).
create table public.crm_opportunity_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  opportunity_id uuid not null references public.crm_opportunities (id) on delete cascade,
  from_stage_id uuid references public.crm_stages (id) on delete set null,
  to_stage_id uuid references public.crm_stages (id) on delete set null,
  actor_id uuid references auth.users (id) on delete set null,
  lost_reason text,
  created_at timestamptz not null default now()
);
create index crm_opportunity_events_opp_idx on public.crm_opportunity_events (opportunity_id, created_at desc);

create or replace function app.crm_opportunity_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_outcome text;
  v_archived timestamptz;
  v_stage_changed boolean := tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id;
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    if new.workspace_id <> old.workspace_id then raise exception 'Não é possível mover a oportunidade de workspace' using errcode = '22023'; end if;
    new.created_by := old.created_by;
  end if;
  select outcome, archived_at into v_outcome, v_archived from public.crm_stages where id = new.stage_id and workspace_id = new.workspace_id;
  if v_outcome is null then raise exception 'Estágio inválido para este workspace' using errcode = '22023'; end if;
  if v_stage_changed and v_archived is not null then raise exception 'Estágio arquivado' using errcode = '22023'; end if;
  if (tg_op = 'INSERT' or new.account_id is distinct from old.account_id) and not exists (
    select 1 from public.crm_accounts a where a.id = new.account_id and a.workspace_id = new.workspace_id
  ) then raise exception 'Cliente inválido para este workspace' using errcode = '22023'; end if;
  if new.assignee_id is not null and not exists (
    select 1 from public.workspace_members m where m.workspace_id = new.workspace_id and m.user_id = new.assignee_id
  ) then raise exception 'Responsável não é membro do workspace' using errcode = '22023'; end if;

  if v_outcome = 'open' then
    new.lost_reason := null;
    new.closed_at := null;
  else
    if v_outcome = 'lost' then
      new.lost_reason := nullif(btrim(coalesce(new.lost_reason, '')), '');
      if new.lost_reason is null then raise exception 'Informe o motivo da perda' using errcode = '22023'; end if;
    else
      new.lost_reason := null;
    end if;
    new.closed_at := case when v_stage_changed then now() else coalesce(old.closed_at, now()) end;
  end if;
  return new;
end;
$$;
create trigger crm_opportunities_guard before insert or update on public.crm_opportunities for each row execute function app.crm_opportunity_guard();

create or replace function app.crm_opportunity_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    insert into public.crm_opportunity_events (workspace_id, opportunity_id, from_stage_id, to_stage_id, actor_id, lost_reason)
    values (new.workspace_id, new.id, case when tg_op = 'UPDATE' then old.stage_id end, new.stage_id, auth.uid(), new.lost_reason);
  end if;
  return null;
end;
$$;
create trigger crm_opportunities_log after insert or update of stage_id on public.crm_opportunities
  for each row execute function app.crm_opportunity_log();

-- ---------------------------------------------------------------- Propostas

create table public.crm_proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid not null references public.crm_accounts (id) on delete cascade,
  opportunity_id uuid references public.crm_opportunities (id) on delete set null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Número sequencial por workspace (atribuído pelo gatilho).
  number int not null default 0,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'rejected', 'expired')),
  issued_on date not null,
  valid_until date not null,
  notes text check (notes is null or char_length(notes) <= 4000),
  subtotal_cents bigint not null default 0 check (subtotal_cents >= 0),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  total_cents bigint not null default 0 check (total_cents >= 0),
  sent_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until >= issued_on),
  check (discount_cents <= subtotal_cents and total_cents = subtotal_cents - discount_cents),
  unique (workspace_id, number)
);
create index crm_proposals_account_idx on public.crm_proposals (account_id, created_at desc);
create trigger crm_proposals_updated before update on public.crm_proposals for each row execute function app.set_updated_at();

create table public.crm_proposal_items (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.crm_proposals (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  position int not null check (position between 1 and 100),
  description text not null check (char_length(btrim(description)) between 1 and 300),
  -- Quantidade em milésimos (1000 = 1 unidade).
  quantity_milli bigint not null check (quantity_milli > 0 and quantity_milli <= 1000000000),
  unit_price_cents bigint not null check (unit_price_cents >= 0 and unit_price_cents <= 100000000000),
  -- Teto por linha (R$ 100 bilhões) igual a MAX_LINE_TOTAL_CENTS: o total cabe com folga em Number do JS.
  line_total_cents bigint not null check (line_total_cents >= 0 and line_total_cents <= 10000000000000),
  unique (proposal_id, position)
);

create or replace function app.crm_proposal_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opp_account uuid;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.crm_accounts a where a.id = new.account_id and a.workspace_id = new.workspace_id) then
      raise exception 'Cliente inválido para este workspace' using errcode = '22023';
    end if;
    if new.opportunity_id is not null then
      select account_id into v_opp_account from public.crm_opportunities o where o.id = new.opportunity_id and o.workspace_id = new.workspace_id;
      if v_opp_account is null or v_opp_account <> new.account_id then
        raise exception 'Oportunidade inválida para este cliente' using errcode = '22023';
      end if;
    end if;
    -- Numeração sequencial sem corrida: bloqueia a linha do workspace durante a atribuição.
    perform 1 from public.workspaces where id = new.workspace_id for update;
    select coalesce(max(number), 0) + 1 into new.number from public.crm_proposals where workspace_id = new.workspace_id;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.status := 'draft';
    new.subtotal_cents := 0;
    new.discount_cents := 0;
    new.total_cents := 0;
    new.sent_at := null;
    new.decided_at := null;
    return new;
  end if;

  if new.status is distinct from old.status then
    -- Mesmas transições de src/server/finance/proposal.ts (canTransition).
    if not (
      (old.status = 'draft' and new.status in ('sent', 'expired'))
      or (old.status = 'sent' and new.status in ('accepted', 'rejected', 'expired', 'draft'))
      or (old.status = 'expired' and new.status = 'draft')
    ) then
      raise exception 'Mudança de status não permitida (% → %)', old.status, new.status using errcode = '22023';
    end if;
    if new.status = 'sent' then
      if not exists (select 1 from public.crm_proposal_items i where i.proposal_id = new.id) then
        raise exception 'Adicione ao menos um item antes de enviar a proposta' using errcode = '22023';
      end if;
      new.sent_at := now();
    elsif new.status in ('accepted', 'rejected') then
      new.decided_at := now();
    elsif new.status = 'draft' then
      new.sent_at := null;
      new.decided_at := null;
    end if;
    insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id, metadata)
    values (new.workspace_id, auth.uid(), 'crm.proposal.' || new.status, 'crm_proposal', new.id::text,
            jsonb_build_object('from', old.status, 'totalCents', new.total_cents));
  end if;
  return new;
end;
$$;
create trigger crm_proposals_guard before insert or update on public.crm_proposals for each row execute function app.crm_proposal_guard();

-- Substitui os itens de uma proposta em rascunho e recalcula os totais (atômico, conferido no banco).
create or replace function public.crm_set_proposal_items(p_proposal uuid, p_items jsonb, p_discount bigint)
returns table (subtotal_cents bigint, discount_cents bigint, total_cents bigint)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_ws uuid;
  v_status text;
  v_subtotal bigint;
begin
  if auth.uid() is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select p.workspace_id, p.status into v_ws, v_status from public.crm_proposals p where p.id = p_proposal for update;
  if v_ws is null or not app.can(v_ws, 'crm', 'read') then raise exception 'Proposta não encontrada' using errcode = 'P0002'; end if;
  if not app.can(v_ws, 'crm', 'write') then raise exception 'Sem permissão para editar propostas' using errcode = '42501'; end if;
  if v_status <> 'draft' then raise exception 'Só propostas em rascunho podem ter itens alterados' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then raise exception 'Itens inválidos' using errcode = '22023'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x
    where jsonb_typeof(x) <> 'object'
       or char_length(btrim(coalesce(x->>'description', ''))) not between 1 and 300
       or coalesce(x->>'quantityMilli', '') !~ '^[0-9]{1,10}$' or (x->>'quantityMilli')::bigint not between 1 and 1000000000
       or coalesce(x->>'unitPriceCents', '') !~ '^[0-9]{1,12}$' or (x->>'unitPriceCents')::bigint > 100000000000
  ) then raise exception 'Item de proposta inválido' using errcode = '22023'; end if;

  delete from public.crm_proposal_items i where i.proposal_id = p_proposal;
  insert into public.crm_proposal_items (proposal_id, workspace_id, position, description, quantity_milli, unit_price_cents, line_total_cents)
  select p_proposal, v_ws, x.ord::int, btrim(x.v->>'description'), (x.v->>'quantityMilli')::bigint, (x.v->>'unitPriceCents')::bigint,
         -- quantidade (milésimos) × preço, arredondado meio-para-cima no centavo (numeric evita estouro de bigint).
         floor(((x.v->>'quantityMilli')::numeric * (x.v->>'unitPriceCents')::numeric + 500) / 1000)::bigint
  from jsonb_array_elements(p_items) with ordinality as x(v, ord);

  select coalesce(sum(i.line_total_cents), 0) into v_subtotal from public.crm_proposal_items i where i.proposal_id = p_proposal;
  if p_discount is null or p_discount < 0 or p_discount > v_subtotal then
    raise exception 'O desconto não pode ser maior que o subtotal' using errcode = '22023';
  end if;
  update public.crm_proposals p set subtotal_cents = v_subtotal, discount_cents = p_discount, total_cents = v_subtotal - p_discount where p.id = p_proposal;
  return query select v_subtotal, p_discount, v_subtotal - p_discount;
end;
$$;
revoke all on function public.crm_set_proposal_items(uuid, jsonb, bigint) from public, anon;
grant execute on function public.crm_set_proposal_items(uuid, jsonb, bigint) to authenticated;

-- ---------------------------------------------------------------- RLS

alter table public.crm_stages enable row level security;
alter table public.crm_accounts enable row level security;
alter table public.crm_opportunities enable row level security;
alter table public.crm_opportunity_events enable row level security;
alter table public.crm_proposals enable row level security;
alter table public.crm_proposal_items enable row level security;

create policy crm_stages_read on public.crm_stages for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
create policy crm_stages_insert on public.crm_stages for insert to authenticated
  with check (app.can(workspace_id, 'crm', 'write') and app.is_business_workspace(workspace_id));
create policy crm_stages_update on public.crm_stages for update to authenticated
  using (app.can(workspace_id, 'crm', 'write')) with check (app.can(workspace_id, 'crm', 'write'));
create policy crm_stages_delete on public.crm_stages for delete to authenticated using (app.can(workspace_id, 'crm', 'delete'));

create policy crm_accounts_read on public.crm_accounts for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
create policy crm_accounts_insert on public.crm_accounts for insert to authenticated
  with check (app.can(workspace_id, 'crm', 'write') and app.is_business_workspace(workspace_id));
create policy crm_accounts_update on public.crm_accounts for update to authenticated
  using (app.can(workspace_id, 'crm', 'write')) with check (app.can(workspace_id, 'crm', 'write'));
create policy crm_accounts_delete on public.crm_accounts for delete to authenticated using (app.can(workspace_id, 'crm', 'delete'));

create policy crm_opportunities_read on public.crm_opportunities for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
create policy crm_opportunities_insert on public.crm_opportunities for insert to authenticated
  with check (app.can(workspace_id, 'crm', 'write') and app.is_business_workspace(workspace_id));
create policy crm_opportunities_update on public.crm_opportunities for update to authenticated
  using (app.can(workspace_id, 'crm', 'write')) with check (app.can(workspace_id, 'crm', 'write'));
create policy crm_opportunities_delete on public.crm_opportunities for delete to authenticated using (app.can(workspace_id, 'crm', 'delete'));

create policy crm_opportunity_events_read on public.crm_opportunity_events for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
revoke insert, update, delete on public.crm_opportunity_events from authenticated;

create policy crm_proposals_read on public.crm_proposals for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
create policy crm_proposals_insert on public.crm_proposals for insert to authenticated
  with check (app.can(workspace_id, 'crm', 'write') and app.is_business_workspace(workspace_id));
create policy crm_proposals_update on public.crm_proposals for update to authenticated
  using (app.can(workspace_id, 'crm', 'write')) with check (app.can(workspace_id, 'crm', 'write'));
create policy crm_proposals_delete on public.crm_proposals for delete to authenticated
  using (app.can(workspace_id, 'crm', 'delete') and status = 'draft');
-- Totais, cliente e numeração não são editáveis pelo cliente (só pela função crm_set_proposal_items / gatilho).
revoke update on public.crm_proposals from authenticated;
grant update (title, valid_until, notes, status) on public.crm_proposals to authenticated;

create policy crm_proposal_items_read on public.crm_proposal_items for select to authenticated using (app.can(workspace_id, 'crm', 'read'));
revoke insert, update, delete on public.crm_proposal_items from authenticated;

revoke all on public.crm_stages, public.crm_accounts, public.crm_opportunities, public.crm_opportunity_events,
  public.crm_proposals, public.crm_proposal_items from anon;
