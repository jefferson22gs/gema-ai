-- Rebranding Appassessor (30/11/2026): o nome padrão da assistente deixa de ser "Gema".
-- Migration aditiva: muda apenas o DEFAULT para contas novas. Nomes já gravados em profiles não são
-- alterados (podem ter sido escolhidos pelo usuário em Configurações/Onboarding).
alter table public.profiles alter column assistant_name set default 'Assessora';
