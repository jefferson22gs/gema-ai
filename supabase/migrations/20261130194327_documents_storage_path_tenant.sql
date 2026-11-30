-- Revisão independente HML-02 (achado médio): `documents.storage_path` não estava amarrado ao titular.
-- Um usuário podia gravar uma linha no PRÓPRIO workspace apontando para o caminho de outro titular e:
--  (a) ler um objeto ainda não removido do bucket (a política de leitura de storage.objects libera por existência da linha);
--  (b) apagar a linha e fazer o trigger de limpeza (security definer) remover o objeto alheio.
-- Todos os pontos de gravação do app já usam `<workspace_id>/<owner_id>/<arquivo>` (storagePathFor).
-- Aditiva: check `not valid` (não reescreve dados antigos) + validação em seguida; o trigger também confere.

alter table public.documents drop constraint if exists documents_storage_path_tenant;
alter table public.documents add constraint documents_storage_path_tenant
  check (split_part(storage_path, '/', 1) = workspace_id::text and split_part(storage_path, '/', 2) = owner_id::text) not valid;
alter table public.documents validate constraint documents_storage_path_tenant;

-- Defesa em profundidade: o trigger só enfileira caminho que pertence ao workspace/titular da linha apagada.
create or replace function app.enqueue_storage_deletion() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if split_part(old.storage_path, '/', 1) = old.workspace_id::text and split_part(old.storage_path, '/', 2) = old.owner_id::text then
    insert into public.storage_deletions (bucket, path, reason)
    values ('documents', old.storage_path, coalesce(current_setting('app.deletion_reason', true), 'row_deleted'))
    on conflict (bucket, path) do update set done_at = null, attempts = 0, last_error = null;
  end if;
  return old;
end $$;
revoke all on function app.enqueue_storage_deletion() from public, anon, authenticated;
