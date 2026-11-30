-- HML-02 #7: arquivos órfãos no bucket privado `documents`.
-- Antes: o expurgo de documentos excluídos e o `on delete cascade` de workspace/conta apagavam a LINHA, mas o
-- objeto no Storage ficava para sempre (dado pessoal retido sem registro). Agora toda remoção física de
-- `documents` grava o caminho numa fila durável, na MESMA transação; um job drena a fila com retry.
-- Aditiva. Tabela interna: RLS ligada, sem política e sem grant para anon/authenticated (só service_role).

create table if not exists public.storage_deletions (
  id bigint generated always as identity primary key,
  bucket text not null default 'documents',
  path text not null,
  reason text not null,
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  unique (bucket, path)
);
alter table public.storage_deletions enable row level security;
revoke all on public.storage_deletions from anon, authenticated;
grant select, insert, update, delete on public.storage_deletions to service_role;
create index if not exists storage_deletions_pending_idx on public.storage_deletions (created_at) where done_at is null;

-- security definer: o delete pode vir do cascade disparado por um usuário comum (exclusão de conta/workspace),
-- que não tem grant na fila. search_path fixo; não é chamável diretamente (função de trigger).
create or replace function app.enqueue_storage_deletion() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.storage_deletions (bucket, path, reason)
  values ('documents', old.storage_path, coalesce(current_setting('app.deletion_reason', true), 'row_deleted'))
  on conflict (bucket, path) do update set done_at = null, attempts = 0, last_error = null;
  return old;
end $$;
revoke all on function app.enqueue_storage_deletion() from public, anon, authenticated;

drop trigger if exists documents_storage_cleanup on public.documents;
create trigger documents_storage_cleanup
  after delete on public.documents
  for each row execute function app.enqueue_storage_deletion();
