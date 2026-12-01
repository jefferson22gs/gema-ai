-- V5: resultado da aprovação entra no outbox NA MESMA transação da decisão/execução.
-- Aviso genérico: nunca replica argumentos, nomes, saldos ou conteúdo de documentos no canal.
-- O dispatcher existente revalida vínculo, consentimento e horário antes do envio; nenhum grant novo ao cliente.
create or replace function app.notify_app_approval_outcome()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.requires_app_approval
     and new.status is distinct from old.status
     and new.status in ('succeeded', 'failed', 'rejected', 'cancelled', 'expired') then
    insert into public.notification_outbox
      (workspace_id, user_id, kind, title, body, channels, dedupe_key, data)
    values (
      new.workspace_id, new.actor_id, 'approval_result', 'Resultado da aprovação',
      case new.status
        when 'succeeded' then 'Sua operação foi concluída. Consulte os detalhes em Aprovações no aplicativo.'
        when 'rejected' then 'Sua operação foi rejeitada. Nenhuma ação foi executada.'
        when 'cancelled' then 'Sua operação foi cancelada. Consulte o histórico em Aprovações no aplicativo.'
        when 'expired' then 'Sua aprovação expirou. Faça um novo pedido se ainda precisar da operação.'
        else 'Não foi possível concluir sua operação. Consulte os detalhes em Aprovações no aplicativo.'
      end,
      array['dashboard', 'whatsapp'], 'approval-result:' || new.id::text,
      jsonb_build_object('executionId', new.id, 'status', new.status)
    ) on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function app.notify_app_approval_outcome() from public, anon, authenticated;
create trigger ai_tool_executions_notify_app_outcome
  after update on public.ai_tool_executions
  for each row execute function app.notify_app_approval_outcome();
