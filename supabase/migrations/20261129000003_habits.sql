-- GEMA AI — Hábitos e registros (TSK-02). Pessoais por padrão; um registro por hábito por dia local.

create table public.habits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  visibility text not null default 'private' check (visibility in ('private', 'workspace')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  frequency text not null default 'daily' check (frequency in ('daily', 'weekly')),
  target_per_period int not null default 1 check (target_per_period between 1 and 7),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (frequency = 'weekly' or target_per_period = 1)
);
create index habits_ws_idx on public.habits (workspace_id, owner_id) where archived_at is null;
create trigger habits_updated before update on public.habits for each row execute function app.set_updated_at();

create table public.habit_logs (
  habit_id uuid not null references public.habits (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  done_on date not null,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  primary key (habit_id, done_on)
);
create index habit_logs_owner_idx on public.habit_logs (owner_id, done_on desc);

alter table public.habits enable row level security;
alter table public.habit_logs enable row level security;
create policy habits_read on public.habits for select to authenticated using (app.can_read(workspace_id, visibility, owner_id));
create policy habits_insert on public.habits for insert to authenticated with check (owner_id = auth.uid() and app.is_member(workspace_id, 'member'));
create policy habits_update on public.habits for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy habits_delete on public.habits for delete to authenticated using (owner_id = auth.uid());

-- Registro: só o dono do hábito, no mesmo workspace, sem data futura (tolerância de 1 dia para fusos).
create policy habit_logs_read on public.habit_logs for select to authenticated
  using (exists (select 1 from public.habits h where h.id = habit_id and app.can_read(h.workspace_id, h.visibility, h.owner_id)));
create policy habit_logs_insert on public.habit_logs for insert to authenticated with check (
  owner_id = auth.uid() and done_on <= current_date + 1 and done_on >= current_date - 400
  and exists (select 1 from public.habits h where h.id = habit_id and h.owner_id = auth.uid() and h.workspace_id = habit_logs.workspace_id and h.archived_at is null)
);
create policy habit_logs_delete on public.habit_logs for delete to authenticated using (owner_id = auth.uid());
revoke update on public.habit_logs from authenticated;
revoke all on public.habits, public.habit_logs from anon;
