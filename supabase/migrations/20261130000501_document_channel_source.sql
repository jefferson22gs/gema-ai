-- GEMA AI — WA-06: documentos recebidos pelo WhatsApp entram no cofre do titular (aditivo).
-- Origem do arquivo + id da mensagem do provedor: reentrega do mesmo webhook nunca duplica o documento.
alter table public.documents
  add column if not exists source text not null default 'upload' check (source in ('upload', 'whatsapp')),
  add column if not exists source_message_id text;

create unique index if not exists documents_source_message_uidx
  on public.documents (workspace_id, source, source_message_id) where source_message_id is not null;
