-- Super Admin: chaves liga/desliga de TODAS as integrações e configurações de plataforma (sem deploy).
-- Aditiva: só cria tabela e flags novas. Flags existentes mantêm o estado atual.

-- 1) Configurações de plataforma não secretas (ex.: motor do WhatsApp, número público). Segredos continuam só no
--    ambiente do servidor. Server-only: RLS ligada sem política e sem grant para anon/authenticated.
create table public.platform_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]{2,60}$'),
  value text not null check (char_length(value) <= 200),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;

-- 2) Flags que faltavam para cada integração ter um liga/desliga com efeito real. Nascem LIGADAS para não mudar
--    o comportamento atual: desligar é decisão do administrador.
insert into public.feature_flags (key, description, enabled) values
  ('integration.gemini', 'Assistente de IA (Gemini): respostas no app e no WhatsApp.', true),
  ('integration.resend', 'E-mail transacional pelo Resend.', true),
  ('integration.brevo', 'E-mail de reserva pelo Brevo.', true),
  ('integration.asaas', 'Assinaturas e cobranças pelo Asaas.', true),
  ('integration.mercadopago', 'Mercado Pago (homologação): checkout e notificações de teste.', true)
on conflict (key) do nothing;

-- Google passa a ter efeito real (antes era marcado como "sem efeito").
update public.feature_flags set description = 'Google (Agenda, Contatos, Gmail, Drive): conexões e sincronizações.' where key = 'integration.google';
