-- GEMA AI — Planejamento de viagem (TRV-01): viagem, participantes, roteiro por dia, orçamento por
-- categoria x gasto real, checklist com documentos vinculados.
--
-- Acesso (sem módulo próprio ainda: usa o módulo "calendar", que já existe na matriz de papéis):
--   * leitura: dono; ou participante / viagem compartilhada (visibility = 'workspace') com calendar.read;
--   * edição do conteúdo (roteiro, orçamento, checklist, vínculos de gasto): dono; ou participante com
--     calendar.write; ou administrador em viagem compartilhada;
--   * dados da viagem (nome, datas, visibilidade, participantes, exclusão): dono ou admin (app.can_write).
-- Viagem privada sem participantes é só do dono.
--
-- Gasto real: tabela de vínculo trip_expenses (lançamento -> viagem + categoria da viagem) em vez de coluna
-- em transactions: não altera a tabela do razão (grants/triggers/serviços/IA intactos), permite categoria
-- própria da viagem (hospedagem, passagens…) independente da categoria financeira, um lançamento pertence a
-- no máximo uma viagem (unique) e excluir a viagem só remove os vínculos, nunca lançamentos.
-- Vincular é um ato explícito de compartilhar o VALOR com quem vê a viagem: public.trip_spent_entries devolve
-- só categoria/tipo/valor (sem descrição) para o total real ser o mesmo para todos; a descrição de um
-- lançamento privado continua visível apenas para quem já o enxergava pela RLS de transactions.

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  visibility text not null default 'workspace' check (visibility in ('private', 'workspace')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  destination text not null check (char_length(btrim(destination)) between 1 and 120),
  starts_on date not null,
  ends_on date not null,
  notes text check (notes is null or char_length(notes) <= 2000),
  currency text not null default 'BRL' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trips_dates check (ends_on >= starts_on and ends_on - starts_on <= 365)
);
create index trips_ws_idx on public.trips (workspace_id, starts_on desc);
create trigger trips_updated before update on public.trips for each row execute function app.set_updated_at();

create table public.trip_participants (
  trip_id uuid not null references public.trips (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  added_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index trip_participants_user_idx on public.trip_participants (user_id);

create table public.trip_itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  -- Horário LOCAL do destino (sem fuso: é o que aparece no roteiro).
  starts_at time,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  place text check (place is null or char_length(place) <= 160),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index trip_itinerary_trip_idx on public.trip_itinerary_items (trip_id, day, starts_at nulls first);
create trigger trip_itinerary_updated before update on public.trip_itinerary_items for each row execute function app.set_updated_at();

create table public.trip_budget_lines (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  category text not null check (category in ('transport', 'lodging', 'food', 'activities', 'shopping', 'insurance', 'other')),
  planned_cents bigint not null check (planned_cents >= 0 and planned_cents <= 100000000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, category)
);
create trigger trip_budget_lines_updated before update on public.trip_budget_lines for each row execute function app.set_updated_at();

create table public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  transaction_id uuid not null unique references public.transactions (id) on delete cascade,
  category text not null default 'other' check (category in ('transport', 'lodging', 'food', 'activities', 'shopping', 'insurance', 'other')),
  linked_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index trip_expenses_trip_idx on public.trip_expenses (trip_id);

create table public.trip_checklist_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  section text not null default 'other' check (section in ('documents', 'luggage', 'tasks', 'other')),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  document_id uuid references public.documents (id) on delete set null,
  checked_at timestamptz,
  checked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index trip_checklist_trip_idx on public.trip_checklist_items (trip_id, section, created_at);
create trigger trip_checklist_updated before update on public.trip_checklist_items for each row execute function app.set_updated_at();

-- Autorização ----------------------------------------------------------------------------------------
create or replace function app.is_trip_participant(p_trip uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.trip_participants p where p.trip_id = p_trip and p.user_id = auth.uid())
$$;
grant execute on function app.is_trip_participant(uuid) to authenticated;

create or replace function app.trip_access(p_trip uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip and app.is_member(t.workspace_id, 'viewer')
      and (
        (t.owner_id = auth.uid() and (p_action = 'read' or app.is_member(t.workspace_id, 'member')))
        or (p_action = 'read'
            and app.can(t.workspace_id, 'calendar', 'read')
            and (t.visibility = 'workspace'
                 or exists (select 1 from public.trip_participants p where p.trip_id = t.id and p.user_id = auth.uid())))
        or (p_action = 'write'
            and app.is_member(t.workspace_id, 'member')
            and app.can(t.workspace_id, 'calendar', 'write')
            and (exists (select 1 from public.trip_participants p where p.trip_id = t.id and p.user_id = auth.uid())
                 or (t.visibility = 'workspace' and app.is_member(t.workspace_id, 'admin'))))
      )
  )
$$;
grant execute on function app.trip_access(uuid, text) to authenticated;

-- Gerir a viagem em si (dados, participantes): dono ou admin em viagem compartilhada.
create or replace function app.trip_manage(p_trip uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.trips t where t.id = p_trip and app.can_write(t.workspace_id, t.visibility, t.owner_id))
$$;
grant execute on function app.trip_manage(uuid) to authenticated;

-- Integridade: filhos no mesmo workspace da viagem; regras específicas por tabela ----------------------
create or replace function app.trip_child_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.trips%rowtype;
  v_ws uuid;
  v_doc public.documents%rowtype;
begin
  select * into t from public.trips where id = new.trip_id;
  if t.id is null or t.workspace_id <> new.workspace_id then
    raise exception 'Viagem indisponível' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and (new.trip_id <> old.trip_id or new.workspace_id <> old.workspace_id) then
    raise exception 'O item não pode mudar de viagem' using errcode = '22023';
  end if;

  if tg_table_name = 'trip_participants' then
    if not exists (select 1 from public.workspace_members m where m.workspace_id = t.workspace_id and m.user_id = new.user_id) then
      raise exception 'Participante não é membro do workspace' using errcode = '22023';
    end if;
    if new.user_id = t.owner_id then
      raise exception 'O dono da viagem já participa' using errcode = '22023';
    end if;
  elsif tg_table_name = 'trip_itinerary_items' then
    if new.day < t.starts_on or new.day > t.ends_on then
      raise exception 'O dia do roteiro precisa estar entre as datas da viagem' using errcode = '22023';
    end if;
    new.title := btrim(regexp_replace(new.title, '\s+', ' ', 'g'));
  elsif tg_table_name = 'trip_expenses' then
    -- Só despesas e estornos contam como gasto (pagamento de fatura/transferência duplicariam valores).
    select workspace_id into v_ws from public.transactions
    where id = new.transaction_id and deleted_at is null and kind in ('expense', 'refund') and status not in ('cancelled', 'reversed');
    if v_ws is null or v_ws <> t.workspace_id then
      raise exception 'Lançamento indisponível para esta viagem' using errcode = '22023';
    end if;
  elsif tg_table_name = 'trip_checklist_items' then
    new.label := btrim(regexp_replace(new.label, '\s+', ' ', 'g'));
    if new.document_id is not null and (tg_op = 'INSERT' or new.document_id is distinct from old.document_id) then
      select * into v_doc from public.documents where id = new.document_id and deleted_at is null;
      if v_doc.id is null or v_doc.workspace_id <> t.workspace_id
         or (auth.uid() is not null and not app.can_read(v_doc.workspace_id, v_doc.visibility, v_doc.owner_id)) then
        raise exception 'Documento indisponível' using errcode = '22023';
      end if;
    end if;
    if new.checked_at is not null and (tg_op = 'INSERT' or old.checked_at is null) then new.checked_by := auth.uid(); end if;
    if new.checked_at is null then new.checked_by := null; end if;
  end if;
  return new;
end;
$$;

create trigger trip_participants_guard before insert or update on public.trip_participants for each row execute function app.trip_child_guard();
create trigger trip_itinerary_guard before insert or update on public.trip_itinerary_items for each row execute function app.trip_child_guard();
create trigger trip_budget_guard before insert or update on public.trip_budget_lines for each row execute function app.trip_child_guard();
create trigger trip_expenses_guard before insert or update on public.trip_expenses for each row execute function app.trip_child_guard();
create trigger trip_checklist_guard before insert or update on public.trip_checklist_items for each row execute function app.trip_child_guard();

-- Mudança de datas não pode deixar itens do roteiro fora do período.
create or replace function app.trip_dates_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.workspace_id <> old.workspace_id then
    raise exception 'A viagem não pode mudar de workspace' using errcode = '22023';
  end if;
  if (new.starts_on <> old.starts_on or new.ends_on <> old.ends_on) and exists (
    select 1 from public.trip_itinerary_items i where i.trip_id = new.id and (i.day < new.starts_on or i.day > new.ends_on)
  ) then
    raise exception 'Há itens do roteiro fora das novas datas; mova-os antes' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger trips_dates_guard before update on public.trips for each row execute function app.trip_dates_guard();

-- RLS -------------------------------------------------------------------------------------------------
alter table public.trips enable row level security;
alter table public.trip_participants enable row level security;
alter table public.trip_itinerary_items enable row level security;
alter table public.trip_budget_lines enable row level security;
alter table public.trip_expenses enable row level security;
alter table public.trip_checklist_items enable row level security;

-- Leitura da própria linha usa as colunas (não app.trip_access): o INSERT ... RETURNING precisa enxergar a
-- linha recém-criada, que ainda não é visível para uma subconsulta em trips.
create policy trips_read on public.trips for select to authenticated
  using (app.is_member(workspace_id, 'viewer') and (owner_id = auth.uid()
    or (app.can(workspace_id, 'calendar', 'read') and (visibility = 'workspace' or app.is_trip_participant(id)))));
create policy trips_insert on public.trips for insert to authenticated
  with check (owner_id = auth.uid() and app.is_member(workspace_id, 'member') and app.can(workspace_id, 'calendar', 'write'));
create policy trips_update on public.trips for update to authenticated
  using (app.can_write(workspace_id, visibility, owner_id)) with check (app.can_write(workspace_id, visibility, owner_id));
create policy trips_delete on public.trips for delete to authenticated using (app.can_write(workspace_id, visibility, owner_id));

create policy trip_participants_read on public.trip_participants for select to authenticated using (app.trip_access(trip_id, 'read'));
create policy trip_participants_insert on public.trip_participants for insert to authenticated
  with check (added_by = auth.uid() and app.trip_manage(trip_id));
create policy trip_participants_delete on public.trip_participants for delete to authenticated
  using (app.trip_manage(trip_id) or user_id = auth.uid());
revoke update on public.trip_participants from authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['trip_itinerary_items', 'trip_budget_lines', 'trip_checklist_items'] loop
    execute format('create policy %1$s_read on public.%1$I for select to authenticated using (app.trip_access(trip_id, ''read''))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check (app.trip_access(trip_id, ''write''))', t);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using (app.trip_access(trip_id, ''write'')) with check (app.trip_access(trip_id, ''write''))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using (app.trip_access(trip_id, ''write''))', t);
  end loop;
end;
$$;

-- Vincular gasto: precisa editar a viagem E poder editar o lançamento (dono, ou admin se compartilhado).
-- A subconsulta em transactions roda sob a RLS de quem vincula.
create policy trip_expenses_read on public.trip_expenses for select to authenticated using (app.trip_access(trip_id, 'read'));
create policy trip_expenses_insert on public.trip_expenses for insert to authenticated
  with check (
    linked_by = auth.uid() and app.trip_access(trip_id, 'write')
    and exists (select 1 from public.transactions x where x.id = transaction_id and app.can_write(x.workspace_id, x.visibility, x.owner_id))
  );
create policy trip_expenses_update on public.trip_expenses for update to authenticated
  using (app.trip_access(trip_id, 'write')) with check (app.trip_access(trip_id, 'write'));
create policy trip_expenses_delete on public.trip_expenses for delete to authenticated
  using (linked_by = auth.uid() or app.trip_manage(trip_id));
revoke update on public.trip_expenses from authenticated;
grant update (category) on public.trip_expenses to authenticated;

-- Gasto real agregado da viagem (categoria, tipo, valor — sem descrição), igual para todos que veem a viagem.
create or replace function public.trip_spent_entries(p_trip uuid)
returns table (category text, kind text, amount_cents bigint)
language sql
stable
security definer
set search_path = public
as $$
  select e.category, x.kind, x.amount_cents
  from public.trip_expenses e
  join public.transactions x on x.id = e.transaction_id and x.workspace_id = e.workspace_id
  where e.trip_id = p_trip and app.trip_access(p_trip, 'read')
    and x.deleted_at is null and x.kind in ('expense', 'refund') and x.status not in ('cancelled', 'reversed')
$$;
revoke all on function public.trip_spent_entries(uuid) from public, anon;
grant execute on function public.trip_spent_entries(uuid) to authenticated, service_role;

revoke all on public.trips, public.trip_participants, public.trip_itinerary_items, public.trip_budget_lines,
  public.trip_expenses, public.trip_checklist_items from anon;
