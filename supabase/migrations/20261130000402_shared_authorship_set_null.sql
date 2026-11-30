-- GEMA AI — LGPD × dados da equipe (aditivo, sem perda de dados).
-- Antes: excluir a conta de um colaborador apagava em cascata o que ele criou em workspaces COMPARTILHADOS
-- (clientes e propostas do CRM, títulos e baixas da empresa, itens de compras, comentários de tarefa, roteiro de viagem).
-- Agora: o registro do workspace permanece e a autoria vira NULL ("ex-membro"). Dados pessoais do titular
-- (lançamentos, conversas, memórias etc., ligados por owner_id) continuam sendo apagados na exclusão.
do $$
declare
  r record;
  v_con text;
begin
  for r in select * from (values
    ('task_comments', 'author_id'),
    ('conversation_notes', 'author_id'),
    ('shopping_items', 'added_by'),
    ('crm_accounts', 'created_by'),
    ('crm_opportunities', 'created_by'),
    ('crm_proposals', 'created_by'),
    ('biz_titles', 'created_by'),
    ('biz_title_payments', 'created_by'),
    ('trip_participants', 'added_by'),
    ('trip_itinerary_items', 'created_by'),
    ('trip_checklist_items', 'created_by')
  ) as t(tbl, col) loop
    select c.conname into v_con
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = format('public.%I', r.tbl)::regclass and c.contype = 'f' and a.attname = r.col
      and c.confrelid = 'auth.users'::regclass;
    if v_con is null then
      raise exception 'FK de %.% para auth.users não encontrada', r.tbl, r.col;
    end if;
    execute format('alter table public.%I drop constraint %I', r.tbl, v_con);
    execute format('alter table public.%I alter column %I drop not null', r.tbl, r.col);
    execute format('alter table public.%I add constraint %I foreign key (%I) references auth.users (id) on delete set null',
      r.tbl, r.tbl || '_' || r.col || '_fkey', r.col);
  end loop;
end;
$$;

-- Os guards do CRM e do financeiro empresarial fixam `created_by := old.created_by` em todo UPDATE (o cliente não
-- pode trocar a autoria). Isso anularia o SET NULL da exclusão de conta. Este trigger roda depois dos guards
-- (triggers BEFORE disparam em ordem alfabética) e só permite a autoria virar NULL quando o autor não existe mais.
create or replace function app.zz_allow_author_erasure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_col text := tg_argv[0];
  v_old uuid;
  v_new uuid;
begin
  execute format('select ($1).%I, ($2).%I', v_col, v_col) into v_old, v_new using old, new;
  if v_old is not null and v_new is not null and v_new = v_old
     and not exists (select 1 from auth.users u where u.id = v_old) then
    new := jsonb_populate_record(new, jsonb_build_object(v_col, null));
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['crm_accounts', 'crm_opportunities', 'crm_proposals', 'biz_titles', 'biz_title_payments'] loop
    execute format('create trigger zz_%1$s_author_erasure before update on public.%1$I for each row execute function app.zz_allow_author_erasure(''created_by'')', t);
  end loop;
end;
$$;
