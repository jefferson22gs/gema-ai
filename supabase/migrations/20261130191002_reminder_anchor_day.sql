-- HML-02 #9: lembrete mensal criado no dia 31 derivava para 28 depois de fevereiro, porque o próximo disparo era
-- calculado a partir da ocorrência anterior (já truncada). Guarda o dia do mês ORIGINAL do lembrete.
-- Aditiva: coluna nula para não-mensais; backfill usa o dia local do próximo disparo atual (melhor informação
-- disponível para lembretes antigos — os que já derivaram mantêm o dia em que estão).
alter table public.reminders add column if not exists anchor_day smallint check (anchor_day between 1 and 31);

update public.reminders
set anchor_day = extract(day from remind_at at time zone timezone)::smallint
where recurrence = 'monthly' and anchor_day is null;
