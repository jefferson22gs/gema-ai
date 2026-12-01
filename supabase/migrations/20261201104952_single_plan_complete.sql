-- Decisão comercial do proprietário (01/12/2026): UM plano, "App Assessor Completo", R$ 21,90/mês, mensal,
-- todos os módulos incluídos. Substitui Essencial/Premium/Família/Business para NOVAS contratações.
--
-- Aditiva e reversível: os planos antigos NÃO são apagados (histórico, assinaturas existentes, cupons); só saem de
-- venda (is_public = false, active = false). Nenhuma assinatura é recobrada: só trials são migrados (não há cobrança
-- em trial) e assinaturas pagas não são tocadas — mudança de preço de cliente pagante exige decisão comercial.
--
-- Limites: política única, editável no Super Admin. Valores iniciais = os do antigo plano Premium (o mais completo
-- para uso pessoal), com membros e conexões suficientes para família e pequena empresa. Ajustar pelo custo real.
-- O período de teste continua 14 dias (condição vigente).

insert into public.plans (id, name, description, price_cents, price_yearly_cents, trial_days, features, limits,
  is_public, active, highlight, sort_order, workspace_kinds)
values (
  'complete', 'App Assessor Completo',
  'Todos os módulos em uma única assinatura: finanças, agenda, tarefas, documentos, família, empresa, automações e assistente.',
  2190, null, 14,
  array['finance', 'calendar', 'tasks', 'documents', 'ai', 'whatsapp', 'open_finance', 'advanced_agents', 'automations', 'reports',
    'smart_documents', 'integrations', 'family', 'business', 'billing_charges', 'fiscal', 'team'],
  '{"ai_messages_month": 1500, "ai_tokens_month": 3000000, "storage_mb": 2048, "automations": 20, "members": 10, "whatsapp_messages_month": 1000, "bank_connections": 5}'::jsonb,
  true, true, true, 0, '{personal,professional,family,business}'
)
on conflict (id) do update set
  name = excluded.name, description = excluded.description, price_cents = excluded.price_cents,
  price_yearly_cents = excluded.price_yearly_cents, features = excluded.features, is_public = true, active = true,
  highlight = true, sort_order = 0, workspace_kinds = excluded.workspace_kinds;

-- Planos antigos: fora de venda, preservados.
update public.plans set is_public = false, active = false, highlight = false
where id in ('essential', 'premium', 'family', 'business', 'executive');

-- Trials em andamento passam para o plano único (sem cobrança envolvida; o prazo do trial é mantido).
update public.subscriptions set plan_id = 'complete'
where status = 'trialing' and plan_id in ('essential', 'premium', 'family', 'business', 'executive');

-- Novos usuários e novos workspaces: sempre o plano único, qualquer que seja o tipo.
create or replace function app.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_trial int;
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), new.email)
  on conflict (id) do nothing;
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;
  select trial_days into v_trial from public.plans where id = 'complete';
  insert into public.workspaces (name, kind, created_by, plan_id) values ('Pessoal', 'personal', new.id, 'complete') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, new.id, 'owner');
  insert into public.subscriptions (workspace_id, plan_id, status, trial_ends_at)
  values (v_ws, 'complete', 'trialing', now() + make_interval(days => coalesce(v_trial, 14)));
  return new;
end;
$$;

create or replace function public.create_workspace(p_name text, p_kind text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_uid uuid := auth.uid();
  v_trial int;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if p_kind not in ('family', 'professional', 'business') then raise exception 'tipo de workspace inválido' using errcode = '22023'; end if;
  select trial_days into v_trial from public.plans where id = 'complete';
  insert into public.workspaces (name, kind, created_by, plan_id) values (p_name, p_kind, v_uid, 'complete') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_uid, 'owner');
  insert into public.subscriptions (workspace_id, plan_id, status, trial_ends_at)
  values (v_ws, 'complete', 'trialing', now() + make_interval(days => coalesce(v_trial, 14)));
  insert into public.audit_logs (workspace_id, actor_id, action, resource_type, resource_id)
  values (v_ws, v_uid, 'workspace.created', 'workspace', v_ws::text);
  return v_ws;
end;
$$;
-- Mantém o endurecimento de grants da migration 20261130192032 (create or replace preserva os privilégios, mas
-- reafirmar deixa explícito que anon continua sem acesso).
revoke execute on function public.create_workspace(text, text) from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated, service_role;
