# Plano de execução — prompt mestre V3.0

Estratégia: fatias verticais completas (migration + RLS + serviço determinístico + ferramenta de IA + tela + testes + docs),
priorizando o que **não depende de credencial externa**. Integrações bloqueadas recebem adaptador + testes de contrato +
entrada em `BLOCKERS.md`, e o trabalho segue.

## Ordem (dependências primeiro)
1. **Fase 0** — continuidade (feito), benchmark (agente em paralelo), docs canônicos.
2. **F1-05** fila persistente genérica (base de WA-05, OF-03, AUT-02).
3. **FIN-02 → FIN-03 → FIN-04 → FIN-05 → FIN-08** motor financeiro determinístico (cartões, parcelas, anti-duplicidade, metas, fluxo de caixa).
4. **AI-02 → AI-03 → AI-04** risco/aprovações exatas → central de aprovações → catálogo de agentes.
5. **OF-01 → OF-02 → OF-03 → OF-04** Open Finance (Pluggy em contrato; sandbox quando houver BLK-05).
6. **WA-04** vinculação inbound; **WA-05** ingestão por fila; **WA-07** inbox.
7. **F1-03 / F1-04** permissões granulares e convites.
8. **SAAS-01** planos editáveis; **UX-01/03/04** navegação mobile, demo, landing.
9. Demais P1/P2 conforme backlog.

## Próxima tarefa executável
**Rebranding Appassessor** aplicado (30/11/2026): marca, paleta, Inter, logos/ícones oficiais, PWA, e-mails, PDF, SEO/OG, 404/erro/loading; pipeline 697 vitest + 52 E2E; revisão visual em `docs/screenshots/brand/`. Detalhes: `docs/BRAND.md`. Pendente de autorização: domínio na Vercel, DNS Cloudflare/Resend, remote GitHub Locakar, migrations no Supabase novo. Em seguida: defeitos HML-02 #3–#9.

**HML-02 #3–#9 corrigidos** (30/11/2026) com prova vermelho/verde por item. **Segunda revisão independente sem bloqueador** (médios corrigidos; baixos em HML-04). **Supabase Appassessor migrado** (44 migrations, RLS em 109 tabelas, advisor sem erro; grants de anon endurecidos). **Próxima ação, depende do usuário:** `DATABASE_URL` do projeto novo; token Cloudflare válido + zona `appassessor.com.br`; PAT GitHub com Contents:write no repo Locakar; chave Resend nova (ver BLOCKERS). Com isso: push, projeto Vercel com envs, DNS e deploy. Executável sem ninguém: segunda revisão independente (falhou por limite de API), OPS-01, DRV-02, MAIL-02.

### Registro histórico anterior (não representa a fila atual)
**WA-06** concluída (CSV/OFX pelo canal com prévia no painel); XLSX fica como melhoria. Em paralelo: PAY-01/SAAS-02 e MAIL-01/DRV-01 por agentes. RLS antes do Storage, limpeza em falha, concorrência e isolamento
entre membros já têm regressões dirigidas. Último incremento: `tests/db/channel-documents.test.ts`
(2 testes aprovados), incluído no pipeline completo aprovado: 583 testes unitários/integração e 50 E2E. **HML-02**: execução independente encerrada sem relatório utilizável
(entrega bloqueada pela ferramenta); auditoria ainda pendente, sem aprovação.
Em seguida: pendências de **SEC-03**, **OPS-01** e adaptadores **MAIL-01**, **DRV-01**, **PAY-01/SAAS-02**,
**AG-03**, **AI-08**, **F1-07**, **RES-01**, **APP-01**. FIS-01 tem validação local de rascunho testada,
sem emissão real; WA-06 ainda não está completo.
Fila real: `TASK_QUEUE.json` (gerada de `IMPLEMENTATION_STATUS.md` por `scripts/build-task-queue.mjs`).
Concluídas em 30/11/2026: permissões individuais, F1-08, UX-02, AI-05, AI-07, SAAS-03, ADM-01, UX-05, UX-06, OF-05,
AI-06, BIZ-01, BIZ-02, DOC-02, TRV-01, AUT-02, AUT-03, INS-01, FIN-14, SEC-01, F0-04 (docs).

## Registro de decisões
| Data | Decisão | Motivo |
|---|---|---|
| 26/11/2026 | Docs canônicos permanecem em `docs/` (nomes da V1); `CLAUDE.md` mapeia nomes pedidos na V3 | Evitar duplicação de documentação |
| 26/11/2026 | Paleta: manter Dark Executive (grafite + dourado) | Prompt V3 manda preservar identidade existente; esmeralda era "sugerida, caso compatível" |
| 26/11/2026 | Open Finance começa somente leitura | Exigência regulatória e do prompt |
| 27/11/2026 | Recursos "core" (finanças manuais, agenda, tarefas, documentos, IA no painel) nunca bloqueiam; pagos exigem assinatura ativa/trial/carência | Usuário nunca perde acesso aos próprios dados por inadimplência |
| 27/11/2026 | Novo usuário: trial do Premium no workspace pessoal; plano `executive` substituído por `business` (antigo mantido inativo) | Experiência completa no teste; não quebrar assinaturas existentes |
| 30/11/2026 | Transferência própria = duas pernas `transfer` com `internal_transfer`, só entre contas do titular não conectadas a banco | Neutra no resultado e no patrimônio; conta conectada recebe a movimentação pelo extrato (evita duplicar) |
| 30/11/2026 | CRM e financeiro empresarial em tabelas próprias (`crm_*`, `biz_*`), só em workspace empresa/profissional | Equipe enxerga a empresa sem acessar o financeiro pessoal dos membros |
| 26/11/2026 | Cálculo financeiro em módulo puro `src/server/finance/` testado | IA não pode ser calculadora oficial |
