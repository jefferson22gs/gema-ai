-- GEMA AI — Listas de compras (SHOP-01).
-- Lista privada: só o dono. Lista compartilhada (visibility = 'workspace'): qualquer membro com tasks.write
-- adiciona, marca e remove itens (uso de família); só o dono/admin renomeia, arquiva ou exclui a lista.

create table public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  visibility text not null default 'workspace' check (visibility in ('private', 'workspace')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shopping_lists_ws_idx on public.shopping_lists (workspace_id) where archived_at is null;

create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.shopping_lists (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  added_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Chave normalizada (minúsculas, sem acento/espaços extras) para não duplicar "Leite" e "leite ".
  name_key text not null,
  quantity numeric(10, 3) check (quantity is null or (quantity > 0 and quantity <= 99999)),
  unit text check (unit is null or char_length(unit) <= 12),
  category text check (category is null or char_length(category) <= 40),
  checked_at timestamptz,
  checked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Item pendente é único por lista (marcado pode repetir: compra recorrente).
create unique index shopping_items_open_uidx on public.shopping_items (list_id, name_key) where checked_at is null;
create index shopping_items_list_idx on public.shopping_items (list_id, checked_at, created_at);

create trigger shopping_lists_updated before update on public.shopping_lists for each row execute function app.set_updated_at();
create trigger shopping_items_updated before update on public.shopping_items for each row execute function app.set_updated_at();

-- Item sempre no mesmo workspace da lista (impede gravar item em lista de outro workspace).
create or replace function app.shopping_item_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from public.shopping_lists l where l.id = new.list_id and l.workspace_id = new.workspace_id and l.archived_at is null) then
    raise exception 'Lista indisponível' using errcode = '22023';
  end if;
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.name_key := lower(translate(new.name, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc'));
  if new.checked_at is not null and (tg_op = 'INSERT' or old.checked_at is null) then new.checked_by := auth.uid(); end if;
  if new.checked_at is null then new.checked_by := null; end if;
  return new;
end;
$$;
create trigger shopping_items_guard before insert or update on public.shopping_items for each row execute function app.shopping_item_guard();

-- Acesso a uma lista: dono, ou lista compartilhada para membros com permissão no módulo tarefas.
create or replace function app.shopping_list_access(p_list uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.shopping_lists l
    where l.id = p_list and app.is_member(l.workspace_id, 'viewer')
      and (l.owner_id = auth.uid() or (l.visibility = 'workspace' and app.can(l.workspace_id, 'tasks', p_action)))
  )
$$;
grant execute on function app.shopping_list_access(uuid, text) to authenticated;

alter table public.shopping_lists enable row level security;
alter table public.shopping_items enable row level security;

create policy shopping_lists_read on public.shopping_lists for select to authenticated
  using (app.can_read(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'tasks', 'read')));
create policy shopping_lists_insert on public.shopping_lists for insert to authenticated
  with check (owner_id = auth.uid() and app.can(workspace_id, 'tasks', 'write'));
create policy shopping_lists_update on public.shopping_lists for update to authenticated
  using (app.can_write(workspace_id, visibility, owner_id)) with check (app.can_write(workspace_id, visibility, owner_id));
create policy shopping_lists_delete on public.shopping_lists for delete to authenticated
  using (app.can_write(workspace_id, visibility, owner_id));

create policy shopping_items_read on public.shopping_items for select to authenticated using (app.shopping_list_access(list_id, 'read'));
create policy shopping_items_insert on public.shopping_items for insert to authenticated
  with check (added_by = auth.uid() and app.shopping_list_access(list_id, 'write'));
create policy shopping_items_update on public.shopping_items for update to authenticated
  using (app.shopping_list_access(list_id, 'write')) with check (app.shopping_list_access(list_id, 'write'));
create policy shopping_items_delete on public.shopping_items for delete to authenticated using (app.shopping_list_access(list_id, 'write'));

revoke all on public.shopping_lists, public.shopping_items from anon;

-- Nome de exibição de quem compartilha algum workspace com o usuário (perfil continua privado: só o nome sai).
create or replace function public.member_display_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.full_name from public.profiles p
  where p.id = p_user and (p_user = auth.uid() or exists (
    select 1 from public.workspace_members a join public.workspace_members b on b.workspace_id = a.workspace_id
    where a.user_id = auth.uid() and b.user_id = p_user
  ))
$$;
revoke all on function public.member_display_name(uuid) from public, anon;
grant execute on function public.member_display_name(uuid) to authenticated, service_role;
