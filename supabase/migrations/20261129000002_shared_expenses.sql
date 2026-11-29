-- GEMA AI — Despesas compartilhadas e saldos entre membros (FAM-01).
-- Privacidade: uma despesa só é vista por quem pagou e por quem participa da divisão (não por todo o workspace);
-- nada do financeiro pessoal entra aqui automaticamente — quem pagou registra (ou compartilha) explicitamente.
-- Divisão calculada no servidor (src/server/finance/split.ts); o banco garante soma exata e membros válidos.

create table public.shared_expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  paid_by uuid not null references auth.users (id) on delete cascade,
  description text not null check (char_length(btrim(description)) between 1 and 200),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  spent_on date not null,
  split_mode text not null check (split_mode in ('equal', 'exact', 'percent')),
  -- Vínculo opcional com o lançamento pessoal de quem pagou (só referência; o lançamento continua privado).
  transaction_id uuid references public.transactions (id) on delete set null,
  idempotency_key text,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key)
);
create index shared_expenses_ws_idx on public.shared_expenses (workspace_id, spent_on desc) where deleted_at is null;

create table public.shared_expense_shares (
  expense_id uuid not null references public.shared_expenses (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  amount_cents bigint not null check (amount_cents >= 0),
  primary key (expense_id, user_id)
);
create index shared_expense_shares_user_idx on public.shared_expense_shares (workspace_id, user_id);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  settled_on date not null,
  note text check (char_length(note) <= 200),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Quem recebe confirma; até lá o acerto aparece como pendente e não entra no saldo.
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index settlements_ws_idx on public.settlements (workspace_id, settled_on desc);

-- Participação: o usuário é quem pagou ou tem parte na despesa.
create or replace function app.shared_expense_visible(p_expense uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.shared_expenses e where e.id = p_expense and e.paid_by = auth.uid())
      or exists (select 1 from public.shared_expense_shares s where s.expense_id = p_expense and s.user_id = auth.uid())
$$;
grant execute on function app.shared_expense_visible(uuid) to authenticated;

alter table public.shared_expenses enable row level security;
alter table public.shared_expense_shares enable row level security;
alter table public.settlements enable row level security;

create policy shared_expenses_read on public.shared_expenses for select to authenticated
  using (app.is_member(workspace_id, 'viewer') and app.shared_expense_visible(id));
-- Criação, alteração e exclusão só pela função register_shared_expense / soft delete por quem criou ou pagou.
revoke insert, delete on public.shared_expenses from authenticated;
revoke update on public.shared_expenses from authenticated;
grant update (deleted_at) on public.shared_expenses to authenticated;
create policy shared_expenses_soft_delete on public.shared_expenses for update to authenticated
  using (created_by = auth.uid() or paid_by = auth.uid()) with check (created_by = auth.uid() or paid_by = auth.uid());

create policy shared_expense_shares_read on public.shared_expense_shares for select to authenticated
  using (app.is_member(workspace_id, 'viewer') and app.shared_expense_visible(expense_id));
revoke insert, update, delete on public.shared_expense_shares from authenticated;

create policy settlements_read on public.settlements for select to authenticated
  using (app.is_member(workspace_id, 'viewer') and auth.uid() in (from_user, to_user));
create policy settlements_insert on public.settlements for insert to authenticated
  with check (created_by = auth.uid() and from_user = auth.uid() and confirmed_at is null
    and app.is_member(workspace_id, 'member')
    and exists (select 1 from public.workspace_members m where m.workspace_id = settlements.workspace_id and m.user_id = to_user));
-- Só quem recebe confirma (e só o campo de confirmação).
revoke update on public.settlements from authenticated;
grant update (confirmed_at) on public.settlements to authenticated;
create policy settlements_confirm on public.settlements for update to authenticated
  using (to_user = auth.uid() and confirmed_at is null) with check (to_user = auth.uid());
create policy settlements_delete_pending on public.settlements for delete to authenticated
  using (created_by = auth.uid() and confirmed_at is null);

revoke all on public.shared_expenses, public.shared_expense_shares, public.settlements from anon;

-- Aviso a quem recebe um acerto (o cliente não escreve na caixa de notificações de outra pessoa).
create or replace function app.notify_settlement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key, data)
  values (new.workspace_id, new.to_user, 'settlement.pending', 'Confirme um acerto',
          'Um membro registrou que pagou R$ ' || to_char(new.amount_cents / 100.0, 'FM999G999G990D00') || ' a você. Confirme em Família.',
          '{dashboard}', 'settlement:' || new.id::text, jsonb_build_object('settlementId', new.id))
  on conflict (user_id, dedupe_key) do nothing;
  return new;
end;
$$;
create trigger settlements_notify after insert on public.settlements for each row execute function app.notify_settlement();

-- Registro atômico: valida membros, permissão de escrita no financeiro e soma exata das partes.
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
  if not app.is_member(p_workspace, 'member') or not app.can(p_workspace, 'finance', 'write') then
    raise exception 'Sem permissão para registrar despesas neste workspace' using errcode = '42501';
  end if;
  -- Só quem pagou registra a despesa em nome próprio (ninguém lança dívida contra terceiros sem ter pago).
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
grant execute on function public.register_shared_expense(uuid, uuid, text, bigint, date, text, jsonb, uuid, text) to authenticated;
