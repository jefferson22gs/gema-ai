-- Endurecimento apontado pelo advisor de segurança do Supabase (projeto Appassessor, 30/11/2026).
-- Aditiva, sem mudança de comportamento para usuários logados:
-- 1) Funções `security definer` que exigem usuário logado deixam de ser executáveis por `anon` (o grant padrão a
--    PUBLIC as expunha na API). Todas já checavam auth.uid(); isto tira a superfície. As públicas da agenda
--    (book_slot, booking_*_public, cancel_booking) continuam liberadas de propósito (AG-02).
-- 2) search_path fixo nas funções auxiliares do schema app (evita sequestro de objetos por search_path).
revoke execute on function public.cancel_execution_plan(uuid) from public, anon;
revoke execute on function public.create_workspace(text, text) from public, anon;
revoke execute on function public.member_effective_permissions(uuid, uuid) from public, anon;
revoke execute on function public.register_shared_expense(uuid, uuid, text, bigint, date, text, jsonb, uuid, text) from public, anon;
revoke execute on function public.set_member_permissions(uuid, uuid, jsonb) from public, anon;

grant execute on function public.cancel_execution_plan(uuid) to authenticated, service_role;
grant execute on function public.create_workspace(text, text) to authenticated, service_role;
grant execute on function public.member_effective_permissions(uuid, uuid) to authenticated, service_role;
grant execute on function public.register_shared_expense(uuid, uuid, text, bigint, date, text, jsonb, uuid, text) to authenticated, service_role;
grant execute on function public.set_member_permissions(uuid, uuid, jsonb) to authenticated, service_role;

alter function app.set_updated_at() set search_path = public, pg_temp;
alter function app.role_rank(text) set search_path = public, pg_temp;
alter function app.guard_approval_args() set search_path = public, pg_temp;
alter function app.fold_pt(text) set search_path = public, pg_temp;
alter function app.document_kind_label(text) set search_path = public, pg_temp;
alter function app.document_search_text(text, text, text, text[], text) set search_path = public, pg_temp;
