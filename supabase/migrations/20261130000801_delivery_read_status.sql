-- GEMA AI — WA-08: status de leitura das mensagens enviadas pelo WhatsApp (aditivo).
-- Amplia os estados aceitos e indexa por mensagem do provedor para aplicar atualizações (entregue → lida).
alter table public.notification_deliveries drop constraint if exists notification_deliveries_status_check;
alter table public.notification_deliveries add constraint notification_deliveries_status_check
  check (status in ('queued', 'accepted', 'delivered', 'read', 'failed', 'bounced', 'ambiguous'));

create index if not exists notification_deliveries_provider_msg_idx
  on public.notification_deliveries (provider, provider_message_id) where provider_message_id is not null;
