# Papéis e permissões administrativas

Separados dos papéis de workspace dos assinantes. Fonte: `src/server/admin/permissions.ts`.
Banco: `platform_admins.role` + `status` (migration `20261201184900_owner_control_center.sql`).

| Papel | Uso | Pode |
|---|---|---|
| Owner (`super_admin`) | Proprietário | Tudo, inclusive equipe, preço, configurações e política de 2 fatores |
| Administrador (`admin`) | Operação | Ler tudo; gerenciar clientes, suporte e operação |
| Financeiro (`finance`) | Cobrança e custos | Assinaturas, preço, custos, simulador, aprovação de comissões |
| Suporte (`support`) | Atendimento | Chamados; consulta de clientes e integrações |
| Marketing (`marketing`) | Site e campanhas | Landing page, campanhas, afiliados |
| Técnico (`technical`) | Infra | Integrações, IA, automações, monitoramento |
| Auditor (`auditor`) | Conformidade | Somente leitura, nenhuma ação |

Permissões: `overview.read`, `clients.read/manage`, `billing.read/manage`, `support.read/manage`, `content.read/manage`,
`integrations.read/manage`, `ai.read/manage`, `operations.read/manage`, `audit.read`, `team.manage`, `settings.manage`,
`training.read`. A matriz completa aparece em Equipe e permissões.

## Garantias
- **Toda página e toda server action** chama `requireAdminPermission(<permissão>)`; serviços chamam
  `assertAdminPermission`. Esconder item do menu não é controle de acesso.
- Administrador **suspenso** não tem nenhuma permissão (`status = 'suspended'`).
- **Último Owner** ativo não pode ser removido, rebaixado ou suspenso: trigger `app.guard_last_owner`, com lock de
  transação para evitar corrida.
- Ninguém remove o próprio acesso pelo painel.
- **2 fatores**: flag `admin.require_mfa` (nasce desligada). Só liga se quem liga já estiver com sessão `aal2`.
- **Auditoria imutável**: trigger `app.audit_logs_append_only` bloqueia UPDATE/DELETE (exceto o SET NULL de workspace
  apagado). Todas as visualizações e ações administrativas são registradas.
- Suspensão de conta: só a administração altera (`app.guard_workspace_admin_fields` bloqueia o titular).

Testes: `tests/db/owner-control-center.test.ts`, `tests/db/owner-control-center-modules.test.ts`.
