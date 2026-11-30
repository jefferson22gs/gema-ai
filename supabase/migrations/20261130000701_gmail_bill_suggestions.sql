-- GEMA AI — MAIL-01: Gmail (somente leitura) + boletos SUGERIDOS ao titular (aditivo).
-- Nada é lançado nem pago automaticamente: a sugestão só vira conta a pagar (pendente) quando o titular confirma.
-- Privacidade: guarda o mínimo — id da mensagem, assunto truncado, remetente, linha digitável, valor e vencimento.
-- Corpo do e-mail e anexos NUNCA são persistidos.

-- 1) Novos provedores Google (superconjunto do anterior: nenhuma linha existente fica inválida) -------------
alter table public.integrations drop constraint if exists integrations_provider_check;
alter table public.integrations add constraint integrations_provider_check check (provider in (
  'google_calendar', 'google_contacts', 'google_gmail', 'google_drive', 'agendafacil365', 'evolution', 'meta_whatsapp'
));

-- 2) Sugestões de conta a pagar detectadas no Gmail ---------------------------------------------------------
create table public.gmail_bill_suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  gmail_message_id text not null check (gmail_message_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  subject text check (char_length(subject) <= 120),
  sender text check (char_length(sender) <= 200),
  email_date date,
  digitable_line text not null check (digitable_line ~ '^[0-9]{47,48}$'),
  boleto_kind text not null check (boleto_kind in ('bancario', 'arrecadacao')),
  amount_cents bigint check (amount_cents > 0),
  due_on date,
  status text not null default 'suggested' check (status in ('suggested', 'confirmed', 'dismissed')),
  transaction_id uuid references public.transactions (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- O mesmo boleto citado em vários e-mails (lembrete, 2ª via) vira UMA sugestão.
  unique (workspace_id, owner_id, digitable_line)
);
create index gmail_bill_suggestions_owner_idx on public.gmail_bill_suggestions (owner_id, workspace_id, status, created_at desc);
create index gmail_bill_suggestions_msg_idx on public.gmail_bill_suggestions (owner_id, gmail_message_id);
create trigger gmail_bill_suggestions_updated before update on public.gmail_bill_suggestions
  for each row execute function app.set_updated_at();

-- RLS: só o titular (mesmo em workspace compartilhado, ninguém mais vê o que veio do e-mail dele).
alter table public.gmail_bill_suggestions enable row level security;
revoke all on public.gmail_bill_suggestions from anon;
create policy gmail_bill_suggestions_owner_read on public.gmail_bill_suggestions for select to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
create policy gmail_bill_suggestions_owner_insert on public.gmail_bill_suggestions for insert to authenticated
  with check (owner_id = auth.uid() and app.can(workspace_id, 'finance', 'write')
              and status = 'suggested' and transaction_id is null and decided_at is null);
-- Decisão única: só sai de 'suggested'; o lançamento vinculado precisa ser do mesmo workspace.
create policy gmail_bill_suggestions_owner_decide on public.gmail_bill_suggestions for update to authenticated
  using (owner_id = auth.uid() and status = 'suggested' and app.is_member(workspace_id, 'viewer'))
  with check (owner_id = auth.uid() and status in ('confirmed', 'dismissed')
              and (transaction_id is null or exists (
                select 1 from public.transactions t where t.id = transaction_id and t.workspace_id = gmail_bill_suggestions.workspace_id)));
create policy gmail_bill_suggestions_owner_delete on public.gmail_bill_suggestions for delete to authenticated
  using (owner_id = auth.uid());
-- Colunas extraídas do e-mail são imutáveis para o cliente; só a decisão muda.
revoke update on public.gmail_bill_suggestions from authenticated;
grant update (status, transaction_id, decided_at) on public.gmail_bill_suggestions to authenticated;
