# Checklist de produção do Control Center (V7)

Estado vivo: `/super-admin/academy` (calculado com evidência). Este arquivo registra o que depende de ação externa.

## Implementado e testado (local, PGlite + E2E sem credenciais)
- Shell com sidebar em 8 categorias, recolhível, drawer no celular, favoritos, breadcrumb, busca Ctrl+K, alertas,
  tema, perfil, troca para o painel do assinante, ambiente, sair.
- Visão geral com período, indicadores definidos, gráficos de 12 meses com dados reais, saúde operacional, central de
  atenção com estado de tratamento e ações rápidas.
- Clientes 360° (filtros, busca, ordenação, paginação, CSV mascarado; ações com justificativa + CONFIRMAR + auditoria).
- Assinaturas por situação; preço versionado com vigência e prévia de impacto (só novas assinaturas).
- Financeiro SaaS (MRR, ARR, recebido, previsto, inadimplência, reembolsos, custos estimados × faturados com câmbio
  identificado, ARPU, LTV, CAC, churn, ponto de equilíbrio; CSV/XLSX/PDF).
- Simulador com premissas de negócio e cenários salvos.
- Suporte (status, prioridade, responsável, prazo, notas internas, respostas rápidas).
- Crescimento: funil anônimo (contagem no servidor, sem cookies de rastreamento), campanhas UTM, afiliados com comissão
  só após aprovação manual, atribuição de cadastro (cookie de primeira parte com UTM/ref).
- CMS da landing (texto validado, sem HTML; seções, banner, FAQ, SEO; rascunho, prévia desktop/tablet/celular,
  publicação, restauração). Preço sempre do plano oficial.
- IA: prompts versionados + playground com usuária fictícia, regras de segurança não editáveis.
- Open Finance: metadados, consentimentos, webhooks; sem dados financeiros.
- Automações do SaaS (gatilho → condição → ação), simulação, idempotência por evento.
- Equipe e papéis, política de 2 fatores, auditoria imutável com filtros.
- Tours (inicial + por tela), Academy, checklist e ajuda. PWA administrativa com manifest próprio.

## Depende de ação externa
| Item | Ação |
|---|---|
| WhatsApp | Parear o número central (o motor da VM não gerou QR em 01/12; investigar o motor exige autorização porque reinicia sessões de outros projetos) |
| E-mail | Verificar o domínio no painel do Resend |
| Pluggy | Enviar o signing secret do webhook; contrato para bancos reais |
| Asaas | Credenciais sandbox e homologação do checkout |
| 2 fatores | Owner cadastrar o próprio código e ligar a política em Equipe |
| Capturas para tutoriais | Sessão administrativa com dados fictícios em produção |
| Google | Verificação dos escopos sensíveis/restritos (Agenda, Contatos, Gmail) |
| Revisão independente | Agentes de revisão falharam por limite da API em 01/12; refazer a auditoria do Control Center |
