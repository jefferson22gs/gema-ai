-- GEMA AI — DRV-01: arquivo importado do Google Drive entra no cofre do titular (aditivo).
-- Origem 'google_drive' + id do arquivo no Drive em source_message_id: importar o mesmo arquivo duas vezes
-- não duplica (índice único documents_source_message_uidx já existente).
alter table public.documents drop constraint if exists documents_source_check;
alter table public.documents add constraint documents_source_check
  check (source in ('upload', 'whatsapp', 'google_drive'));
