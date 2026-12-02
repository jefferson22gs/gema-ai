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

Controles de integração (02/12): validar pareamento físico do chip pelo Owner e entrega do Resend com destinatário autorizado; não ativar cobrança real.

**Estado (30/11/2026, noite):** produção ativa em https://appassessor.com.br (Vercel + Supabase, SSL, cron 5 min via pg_cron).
V5 entregue em código e testes: nome App Assessor (BRAND-02), número único com vínculo em 1 clique, menu e orientação a
desconhecidos (WA-10), aprovação por nível com link autenticado (WA-11), central do WhatsApp (ADM-WA) e de integrações
(ADM-INT), categorias próprias (FIN-15). WA-11, ADM-WA e ADM-INT permanecem **Em implementação**, não concluídas.
Revisão independente interrompida por limite da API (sem parecer). Revisão local das aprovações reproduziu e corrigiu
quatro falhas: viaApp aceitando contexto WhatsApp, workspace ignorado, membro revogado lendo resumo e proteção gravada
em transação separada da operação. Regressões em `tests/db/approval-boundaries.test.ts`; 89 testes dirigidos passaram.
Pipeline completo atualizado em execução; o anterior passou com 756 Vitest e 52 E2E, antes dessas correções.

**01/12/2026:** plano único R$ 21,90 (SAAS-04) testado; código publicado também em `locakarveiculos-ops/appassessor`. Checkout Asaas real depende de credencial.

**02/12/2026:** Owner Control Center (ADM-V7) implementado e testado; pendências externas em docs/admin/PRODUCTION_CHECKLIST.md (WhatsApp sem pareamento — motor da VM não gera QR; Resend sem domínio verificado; segredo do webhook Pluggy; Asaas). Revisão independente do V7 não concluída (limite da API).

**02/12/2026 — WhatsApp/Mercado Pago:** Evolution `appassessor` é o motor principal configurado; sessão aguarda pareamento. Roteamento impede respostas e vínculos de outro motor. Mercado Pago está implementado apenas para homologação isolada; Asaas segue vigente.

**Próximas executáveis sem credencial (ordem):**
1. Fechar WA-11: resultado auditado/notificado ao WhatsApp, retorno ao link após login e testes E2E autenticados; revisar permissões granulares das ações administrativas. Revisão independente continua pendente (não repetir chamadas enquanto houver limite da API).
2. Lacunas da matriz: gráficos salvos (F10), XLSX pelo WhatsApp, avisar participantes ao remarcar (A6), linha do tempo (O6).
3. Realtime do painel para refletir operações do WhatsApp (V5 §7) — hoje reflete no próximo carregamento.
4. Teste de carga controlado da fila (V5 §8), sem prometer capacidade.
5. HML-04 (achados baixos).

**Bloqueado por terceiros (ver BLOCKERS):** chave Resend (e-mail de cadastro/senha), PAT GitHub com escrita no repo Locakar,
token Cloudflare com permissão na zona, instância/número do WhatsApp (decisão de onde hospedar), Google OAuth, Pluggy, Asaas.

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
