-- GEMA AI — Modelo de automação "Orçamento no limite" (aditivo).
-- Avisa quando o gasto do mês numa categoria chega a 80% e a 100% do orçamento definido pelo titular.
-- Apenas amplia a lista de modelos aceitos; regras existentes não mudam.
alter table public.automation_rules drop constraint if exists automation_rules_template_check;
alter table public.automation_rules add constraint automation_rules_template_check
  check (template in ('daily_briefing', 'bill_due_soon', 'weekly_summary', 'task_overdue', 'event_upcoming', 'budget_alert'));
