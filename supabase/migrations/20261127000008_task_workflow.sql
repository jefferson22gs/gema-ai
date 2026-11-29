-- TSK-01: Kanban, checklist e comentários. Mantém completed_at compatível com IA e automações.
alter table public.tasks add column stage text not null default 'todo' check (stage in ('todo','doing','done'));
update public.tasks set stage = 'done' where completed_at is not null;

create or replace function app.guard_task_workflow()
returns trigger language plpgsql set search_path = public as $$
declare
  item jsonb;
  dependency public.tasks%rowtype;
begin
  if jsonb_typeof(new.checklist) <> 'array' or jsonb_array_length(new.checklist) > 100 then
    raise exception 'Checklist inválido (máximo 100 itens)' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(new.checklist) loop
    if jsonb_typeof(item->'text') is distinct from 'string' or char_length(btrim(item->>'text')) not between 1 and 300
       or jsonb_typeof(item->'done') is distinct from 'boolean' then
      raise exception 'Item de checklist inválido' using errcode = '22023';
    end if;
  end loop;

  if tg_op = 'UPDATE' then
    if new.stage is distinct from old.stage then
      new.completed_at := case when new.stage = 'done' then coalesce(new.completed_at, now()) else null end;
    elsif new.completed_at is distinct from old.completed_at then
      new.stage := case when new.completed_at is null then 'todo' else 'done' end;
    end if;
  elsif new.completed_at is not null then new.stage := 'done';
  elsif new.stage = 'done' then new.completed_at := now();
  end if;

  if new.depends_on is not null then
    select * into dependency from public.tasks where id = new.depends_on and workspace_id = new.workspace_id;
    if dependency.id is null then raise exception 'Dependência indisponível neste workspace' using errcode = '22023'; end if;
    -- Uma tarefa compartilhada não pode revelar vínculo a uma tarefa privada.
    if dependency.visibility = 'private' and (new.visibility <> 'private' or new.owner_id <> dependency.owner_id) then
      raise exception 'Dependência privada incompatível' using errcode = '22023';
    end if;
    if exists (
      with recursive chain(id, depends_on) as (
        select id, depends_on from public.tasks where id = new.depends_on
        union select t.id, t.depends_on from public.tasks t join chain c on t.id = c.depends_on
      ) select 1 from chain where id = new.id
    ) then raise exception 'Ciclo de dependência não permitido' using errcode = '22023'; end if;
  end if;
  if new.completed_at is not null then
    if exists (select 1 from jsonb_array_elements(new.checklist) x where x->>'done' = 'false') then
      raise exception 'Conclua o checklist antes de concluir a tarefa' using errcode = '22023';
    end if;
    if new.depends_on is not null and dependency.completed_at is null then
      raise exception 'Conclua a dependência antes desta tarefa' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger tasks_workflow before insert or update on public.tasks for each row execute function app.guard_task_workflow();

create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index task_comments_task_idx on public.task_comments(task_id, created_at);
alter table public.task_comments enable row level security;
create policy task_comments_read on public.task_comments for select to authenticated using (
  exists (select 1 from public.tasks t where t.id = task_id and t.workspace_id = task_comments.workspace_id)
);
create policy task_comments_insert on public.task_comments for insert to authenticated with check (
  author_id = auth.uid() and app.can(workspace_id, 'tasks', 'write') and
  exists (select 1 from public.tasks t where t.id = task_id and t.workspace_id = task_comments.workspace_id
    and app.can_write(t.workspace_id, t.visibility, t.owner_id))
);
revoke update, delete on public.task_comments from authenticated;
revoke all on public.task_comments from anon;
