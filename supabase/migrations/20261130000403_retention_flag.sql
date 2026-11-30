-- GEMA AI — Expurgo por retenção (LGPD, SEC-02). Nasce DESLIGADO: apaga dados de forma definitiva, então só
-- roda depois que o responsável pela plataforma revisar os prazos (BLK-11) e ligar no Super Admin → Configurações.
insert into public.feature_flags (key, description, enabled) values
  ('lgpd.retention_purge', 'Expurgo diário por retenção: conversas além do prazo do workspace, IPs de limite de requisições (2 dias), tentativas de vinculação (30 dias), corpo de webhooks (30 dias) e itens excluídos há mais de 30 dias. Irreversível.', false)
on conflict (key) do nothing;
