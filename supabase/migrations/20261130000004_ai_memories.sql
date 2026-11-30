-- GEMA AI — Memória do assistente (AI-06, GEMA Memory).
-- Fatos curtos e explícitos sobre o titular (preferências, rotina, pessoas, metas), sempre do titular + workspace:
-- nunca compartilhados com outros membros, nem lidos entre workspaces. Só entram no contexto com memória ativada.
-- Embeddings (pgvector) ficam para quando houver provedor configurado (BLK-04); coluna pronta e nula até lá.

create table public.ai_memories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category text not null check (category in ('preference', 'routine', 'person', 'goal', 'work', 'health', 'other')),
  content text not null check (char_length(btrim(content)) between 3 and 500),
  -- Origem: o titular escreveu, confirmou uma sugestão da IA, ou importou.
  source text not null default 'user' check (source in ('user', 'ai_confirmed', 'import')),
  -- Referência opcional à mensagem que originou (rastreabilidade).
  source_message_id uuid references public.messages (id) on delete set null,
  pinned boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_memories_owner_idx on public.ai_memories (workspace_id, owner_id, pinned desc, updated_at desc);
create index ai_memories_fts_idx on public.ai_memories using gin (to_tsvector('portuguese', content));
create trigger ai_memories_updated before update on public.ai_memories for each row execute function app.set_updated_at();

alter table public.ai_memories enable row level security;
-- Estritamente do titular (independente de papel no workspace).
create policy ai_memories_owner on public.ai_memories for all to authenticated
  using (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'))
  with check (owner_id = auth.uid() and app.is_member(workspace_id, 'viewer'));
revoke all on public.ai_memories from anon;
