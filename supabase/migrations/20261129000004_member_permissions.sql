-- GEMA AI — Permissões individuais por membro (tela Membros) e módulos específicos de família.
-- Novos módulos:
--   shared_expenses: ver/registrar despesas divididas SEM acesso ao módulo financeiro;
--   shopping: listas de compras (antes dependia de tarefas).
-- Privilégio mínimo: Familiar deixa de ter escrita no financeiro por padrão; mantém leitura do que é compartilhado
-- e ganha shared_expenses (ver/registrar). Overrides individuais continuam em workspace_members.permissions.

alter table public.role_permissions drop constraint if exists role_permissions_module_check;
alter table public.role_permissions add constraint role_permissions_module_check check (module in (
  'finance', 'banking', 'calendar', 'tasks', 'contacts', 'documents', 'automations', 'crm', 'fiscal', 'reports', 'members', 'settings',
  'shared_expenses', 'shopping'
));

insert into public.role_permissions (role, module, action)
select r, m, a from (values ('owner'), ('admin')) roles(r)
cross join (values ('shared_expenses'), ('shopping')) mods(m)
cross join (values ('read'), ('write'), ('delete'), ('export'), ('manage')) acts(a)
on conflict do nothing;

insert into public.role_permissions (role, module, action) values
  ('manager', 'shared_expenses', 'read'), ('manager', 'shared_expenses', 'write'), ('manager', 'shopping', 'read'), ('manager', 'shopping', 'write'), ('manager', 'shopping', 'delete'),
  ('finance', 'shared_expenses', 'read'), ('finance', 'shared_expenses', 'write'), ('finance', 'shopping', 'read'),
  ('accountant', 'shared_expenses', 'read'),
  ('member', 'shared_expenses', 'read'), ('member', 'shared_expenses', 'write'), ('member', 'shopping', 'read'), ('member', 'shopping', 'write'),
  ('family', 'shared_expenses', 'read'), ('family', 'shared_expenses', 'write'), ('family', 'shopping', 'read'), ('family', 'shopping', 'write'),
  ('viewer', 'shared_expenses', 'read'), ('viewer', 'shopping', 'read')
on conflict do nothing;

-- Familiar: sem escrita no financeiro por padrão (o titular pode liberar individualmente na tela Membros).
delete from public.role_permissions where role = 'family' and module = 'finance' and action = 'write';

-- Listas de compras passam a usar o módulo próprio.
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
      and (l.owner_id = auth.uid() or (l.visibility = 'workspace' and app.can(l.workspace_id, 'shopping', p_action)))
  )
$$;
drop policy if exists shopping_lists_read on public.shopping_lists;
drop policy if exists shopping_lists_insert on public.shopping_lists;
create policy shopping_lists_read on public.shopping_lists for select to authenticated
  using (app.can_read(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'shopping', 'read')));
create policy shopping_lists_insert on public.shopping_lists for insert to authenticated
  with check (owner_id = auth.uid() and app.can(workspace_id, 'shopping', 'write'));

-- Despesas compartilhadas: registrar exige shared_expenses.write (não finance.write).
create or replace function public.register_shared_expense(
  p_workspace uuid, p_paid_by uuid, p_description text, p_amount bigint, p_spent_on date, p_mode text,
  p_shares jsonb, p_transaction uuid, p_idempotency_key text
)
returns table (expense_id uuid, created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_sum bigint;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if not app.is_member(p_workspace, 'member') or not app.can(p_workspace, 'shared_expenses', 'write') then
    raise exception 'Sem permissão para registrar despesas compartilhadas neste workspace' using errcode = '42501';
  end if;
  if p_paid_by <> v_uid then raise exception 'Registre apenas despesas que você pagou' using errcode = '42501'; end if;
  if p_idempotency_key is not null then
    select id into v_id from public.shared_expenses where workspace_id = p_workspace and idempotency_key = p_idempotency_key;
    if v_id is not null then return query select v_id, false; return; end if;
  end if;
  if jsonb_typeof(p_shares) <> 'array' or jsonb_array_length(p_shares) = 0 or jsonb_array_length(p_shares) > 50 then
    raise exception 'Divisão inválida' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_shares) x
    where not exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace and m.user_id = (x->>'userId')::uuid)
  ) then raise exception 'Participante não é membro do workspace' using errcode = '22023'; end if;
  select sum((x->>'cents')::bigint) into v_sum from jsonb_array_elements(p_shares) x;
  if v_sum is distinct from p_amount or exists (select 1 from jsonb_array_elements(p_shares) x where (x->>'cents')::bigint < 0) then
    raise exception 'As partes devem somar o valor da despesa' using errcode = '22023';
  end if;
  if p_transaction is not null and not exists (
    select 1 from public.transactions t where t.id = p_transaction and t.workspace_id = p_workspace and t.owner_id = v_uid
  ) then raise exception 'Lançamento vinculado inválido' using errcode = '22023'; end if;

  insert into public.shared_expenses (workspace_id, created_by, paid_by, description, amount_cents, spent_on, split_mode, transaction_id, idempotency_key)
  values (p_workspace, v_uid, p_paid_by, btrim(p_description), p_amount, p_spent_on, p_mode, p_transaction, p_idempotency_key)
  returning id into v_id;
  insert into public.shared_expense_shares (expense_id, workspace_id, user_id, amount_cents)
  select v_id, p_workspace, (x->>'userId')::uuid, (x->>'cents')::bigint from jsonb_array_elements(p_shares) x;
  insert into public.notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key, data)
  select p_workspace, s.user_id, 'shared_expense.created', 'Nova despesa compartilhada',
         left(btrim(p_description), 80) || ': sua parte é R$ ' || to_char(s.amount_cents / 100.0, 'FM999G999G990D00'),
         '{dashboard}', 'shared-expense:' || v_id::text || ':' || s.user_id::text, jsonb_build_object('expenseId', v_id)
  from public.shared_expense_shares s where s.expense_id = v_id and s.user_id <> v_uid and s.amount_cents > 0;
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id)
  values (p_workspace, v_uid, 'shared_expense.created', 'shared_expense', v_id::text);
  return query select v_id, true;
end;
$$;

drop policy if exists shared_expenses_read on public.shared_expenses;
create policy shared_expenses_read on public.shared_expenses for select to authenticated
  using (app.is_member(workspace_id, 'viewer') and app.shared_expense_visible(id) and app.can(workspace_id, 'shared_expenses', 'read'));

-- Edição de permissões individuais: só por função validada (o cliente não grava o JSON livre).
-- (Grant de tabela inteira prevaleceria sobre revoke de coluna: revoga a tabela e concede só o papel.)
revoke update on public.workspace_members from authenticated;
grant update (role) on public.workspace_members to authenticated;

create or replace function public.set_member_permissions(p_workspace uuid, p_user uuid, p_permissions jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_actor_role text;
  k text;
  a text;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if not app.can(p_workspace, 'members', 'manage') then raise exception 'Sem permissão para gerenciar membros' using errcode = '42501'; end if;
  if p_user = v_uid then raise exception 'Você não pode alterar as próprias permissões' using errcode = '42501'; end if;
  select role into v_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if v_role is null then raise exception 'Membro não encontrado' using errcode = 'P0002'; end if;
  if v_role = 'owner' then raise exception 'As permissões do proprietário não podem ser alteradas' using errcode = '42501'; end if;
  select role into v_actor_role from public.workspace_members where workspace_id = p_workspace and user_id = v_uid;
  if jsonb_typeof(p_permissions) <> 'object' then raise exception 'Permissões inválidas' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_permissions) loop
    if k not in ('finance', 'banking', 'calendar', 'tasks', 'contacts', 'documents', 'automations', 'crm', 'fiscal', 'reports', 'members', 'settings', 'shared_expenses', 'shopping') then
      raise exception 'Módulo inválido: %', k using errcode = '22023';
    end if;
    if jsonb_typeof(p_permissions -> k) <> 'object' then raise exception 'Permissões inválidas' using errcode = '22023'; end if;
    for a in select jsonb_object_keys(p_permissions -> k) loop
      if a not in ('read', 'write', 'delete', 'export', 'manage') or jsonb_typeof(p_permissions -> k -> a) <> 'boolean' then
        raise exception 'Ação inválida: %.%', k, a using errcode = '22023';
      end if;
      -- Só o proprietário concede poderes administrativos (evita escalada entre administradores).
      if k in ('members', 'settings') and (p_permissions -> k ->> a)::boolean and v_actor_role <> 'owner' then
        raise exception 'Apenas o proprietário concede gestão de membros ou configurações' using errcode = '42501';
      end if;
    end loop;
  end loop;
  update public.workspace_members set permissions = p_permissions where workspace_id = p_workspace and user_id = p_user;
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id, metadata)
  values (p_workspace, v_uid, 'workspace.member.permissions_changed', 'workspace_member', p_user::text, jsonb_build_object('permissions', p_permissions));
end;
$$;
grant execute on function public.set_member_permissions(uuid, uuid, jsonb) to authenticated;

-- Matriz efetiva de outro membro (para a tela de quem gerencia).
create or replace function public.member_effective_permissions(p_workspace uuid, p_user uuid)
returns table (module text, action text, allowed boolean, overridden boolean)
language sql
stable
security definer
set search_path = public
as $$
  select mods.m, acts.a,
    coalesce(case when m.permissions -> mods.m ? acts.a then (m.permissions -> mods.m ->> acts.a)::boolean end,
             exists (select 1 from public.role_permissions rp where rp.role = m.role and rp.module = mods.m and rp.action = acts.a)),
    coalesce(m.permissions -> mods.m ? acts.a, false)
  from public.workspace_members m
  cross join unnest(array['finance', 'banking', 'calendar', 'tasks', 'contacts', 'documents', 'automations', 'crm', 'fiscal', 'reports', 'members', 'settings', 'shared_expenses', 'shopping']) mods(m)
  cross join unnest(array['read', 'write', 'delete', 'export', 'manage']) acts(a)
  where m.workspace_id = p_workspace and m.user_id = p_user
    and (p_user = auth.uid() or app.can(p_workspace, 'members', 'manage'))
$$;
grant execute on function public.member_effective_permissions(uuid, uuid) to authenticated;
