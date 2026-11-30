-- GEMA AI — Documentos: pastas, tipos ampliados, vencimento com alerta e busca textual (DOC-02).
-- Aditivo. Busca textual em português (to_tsvector('portuguese')) sobre texto normalizado sem acento
-- (translate, sem depender da extensão unaccent) + fallback ILIKE escapado na camada de serviço.
-- Busca semântica (embeddings) fica para quando houver GEMINI_API_KEY (BLK-04) e índice vetorial.

-- 1) Normalização PT-BR para busca: minúsculas e sem acento (imutável: usada em coluna gerada) -------
create or replace function app.fold_pt(p text)
returns text
language sql
immutable
parallel safe
as $$
  select lower(translate(coalesce(p, ''),
    'áàâãäåéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn'))
$$;
grant execute on function app.fold_pt(text) to authenticated, service_role;

-- 2) Tipos de documento ampliados (superconjunto do anterior: nada existente fica inválido) ----------
alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check check (kind in (
  'receipt', 'invoice', 'contract', 'id', 'other',
  'warranty', 'driver_license', 'insurance', 'passport', 'vehicle', 'tax', 'health'
));

create or replace function app.document_kind_label(p_kind text)
returns text
language sql
immutable
parallel safe
as $$
  select case p_kind
    when 'receipt' then 'comprovante recibo'
    when 'invoice' then 'boleto fatura conta'
    when 'contract' then 'contrato'
    when 'id' then 'documento pessoal identidade rg cpf'
    when 'warranty' then 'garantia nota fiscal'
    when 'driver_license' then 'cnh carteira de motorista habilitacao'
    when 'insurance' then 'seguro apolice'
    when 'passport' then 'passaporte visto'
    when 'vehicle' then 'veiculo crlv ipva licenciamento'
    when 'tax' then 'imposto irpf declaracao'
    when 'health' then 'saude exame receita plano'
    else 'outro'
  end
$$;

-- Texto pesquisável (plpgsql imutável: não é "inlined" na coluna gerada).
create or replace function app.document_search_text(p_title text, p_file text, p_kind text, p_tags text[], p_text text)
returns text
language plpgsql
immutable
parallel safe
as $$
begin
  return app.fold_pt(
    coalesce(p_title, '') || ' ' ||
    regexp_replace(coalesce(p_file, ''), '[._-]+', ' ', 'g') || ' ' ||
    app.document_kind_label(p_kind) || ' ' ||
    coalesce(array_to_string(p_tags, ' '), '') || ' ' ||
    left(coalesce(p_text, ''), 20000)
  );
end;
$$;

-- 3) Pastas por workspace (hierarquia simples; visibilidade privada/workspace) -----------------------
create table public.document_folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Excluir a pasta-mãe devolve as subpastas para a raiz (nunca apaga pastas de outras pessoas em cascata).
  parent_id uuid references public.document_folders (id) on delete set null,
  visibility text not null default 'private' check (visibility in ('private', 'workspace')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_folders_not_self check (parent_id is null or parent_id <> id)
);
create index document_folders_ws_idx on public.document_folders (workspace_id, parent_id);
create unique index document_folders_name_uidx on public.document_folders
  (workspace_id, owner_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), app.fold_pt(name));
create trigger document_folders_updated before update on public.document_folders for each row execute function app.set_updated_at();

-- Integridade da árvore: mesmo workspace, pasta-mãe legível, sem ciclo, até 6 níveis e
-- pasta compartilhada nunca dentro de pasta privada (senão os membros veriam filhos de um pai invisível).
create or replace function app.document_folder_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_owner uuid;
  v_vis text;
  v_cursor uuid;
  v_depth int := 0;
begin
  if tg_op = 'UPDATE' and new.workspace_id <> old.workspace_id then
    raise exception 'A pasta não pode mudar de workspace' using errcode = '22023';
  end if;
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  if new.parent_id is not null then
    select workspace_id, owner_id, visibility into v_ws, v_owner, v_vis from public.document_folders where id = new.parent_id;
    if v_ws is null or v_ws <> new.workspace_id then
      raise exception 'Pasta de destino indisponível' using errcode = '22023';
    end if;
    if auth.uid() is not null and not app.can_read(v_ws, v_vis, v_owner) then
      raise exception 'Pasta de destino indisponível' using errcode = '22023';
    end if;
    if v_vis = 'private' and (new.visibility <> 'private' or v_owner <> new.owner_id) then
      raise exception 'Pasta compartilhada não pode ficar dentro de uma pasta privada' using errcode = '22023';
    end if;
    v_cursor := new.parent_id;
    while v_cursor is not null loop
      if v_cursor = new.id then
        raise exception 'Uma pasta não pode ficar dentro dela mesma' using errcode = '22023';
      end if;
      v_depth := v_depth + 1;
      if v_depth >= 6 then
        raise exception 'Limite de 6 níveis de pastas' using errcode = '22023';
      end if;
      select parent_id into v_cursor from public.document_folders where id = v_cursor;
    end loop;
  end if;
  if tg_op = 'UPDATE' and new.visibility = 'private' and old.visibility = 'workspace' then
    if exists (select 1 from public.document_folders c where c.parent_id = new.id and (c.visibility <> 'private' or c.owner_id <> new.owner_id))
       or exists (select 1 from public.documents d where d.folder_id = new.id and d.deleted_at is null and d.owner_id <> new.owner_id) then
      raise exception 'A pasta contém itens de outras pessoas ou subpastas compartilhadas; não pode virar privada' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger document_folders_guard before insert or update on public.document_folders
  for each row execute function app.document_folder_guard();

alter table public.document_folders enable row level security;
create policy document_folders_read on public.document_folders for select to authenticated
  using (app.can_read(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'documents', 'read')));
create policy document_folders_insert on public.document_folders for insert to authenticated
  with check (owner_id = auth.uid() and app.is_member(workspace_id, 'member') and app.can(workspace_id, 'documents', 'write'));
create policy document_folders_update on public.document_folders for update to authenticated
  using (app.can_write(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'documents', 'write')))
  with check (app.can_write(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'documents', 'write')));
create policy document_folders_delete on public.document_folders for delete to authenticated
  using (app.can_write(workspace_id, visibility, owner_id) and (owner_id = auth.uid() or app.can(workspace_id, 'documents', 'delete')));
revoke all on public.document_folders from anon;

-- 4) Documentos: pasta, título, vencimento, antecedência do alerta, texto extraído e busca -----------
alter table public.documents
  add column if not exists folder_id uuid references public.document_folders (id) on delete set null,
  add column if not exists title text check (title is null or char_length(btrim(title)) between 1 and 120),
  add column if not exists expires_on date,
  -- Antecedência do alerta (dias antes do vencimento); null = sem alerta.
  add column if not exists alert_days_before int default 30 check (alert_days_before is null or alert_days_before between 0 and 365),
  -- Texto extraído (OCR/PDF/TXT) para busca; preenchido pelo pipeline de extração quando existir.
  add column if not exists extracted_text text check (extracted_text is null or char_length(extracted_text) <= 100000);

alter table public.documents
  add column if not exists search_text text
    generated always as (app.document_search_text(title, file_name, kind, tags, extracted_text)) stored,
  add column if not exists search_vector tsvector
    generated always as (to_tsvector('portuguese'::regconfig, app.document_search_text(title, file_name, kind, tags, extracted_text))) stored;

create index if not exists documents_search_idx on public.documents using gin (search_vector);
create index if not exists documents_expiry_idx on public.documents (expires_on) where deleted_at is null and expires_on is not null;
create index if not exists documents_folder_idx on public.documents (folder_id) where folder_id is not null;

-- Documento só entra em pasta do mesmo workspace, legível por quem move; pasta privada só guarda
-- documentos do próprio dono da pasta.
create or replace function app.document_folder_link_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_owner uuid;
  v_vis text;
begin
  if new.folder_id is null then return new; end if;
  select workspace_id, owner_id, visibility into v_ws, v_owner, v_vis from public.document_folders where id = new.folder_id;
  if v_ws is null or v_ws <> new.workspace_id then
    raise exception 'Pasta indisponível' using errcode = '22023';
  end if;
  if auth.uid() is not null and not app.can_read(v_ws, v_vis, v_owner) then
    raise exception 'Pasta indisponível' using errcode = '22023';
  end if;
  if v_vis = 'private' and v_owner <> new.owner_id then
    raise exception 'Pasta privada só guarda documentos do próprio dono' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger documents_folder_guard before insert or update of folder_id, workspace_id on public.documents
  for each row execute function app.document_folder_link_guard();
