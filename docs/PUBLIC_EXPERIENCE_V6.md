# Experiência pública V6 — contrato de implementação

## Direção
App Assessor para pessoas, famílias e pequenos negócios brasileiros. A página deve explicar o produto e levar à demonstração, sem vender uma integração indisponível.

- Paleta oficial preservada: navy #0B1F4B, azul #2563FF, mint #86EFAC; superfícies públicas claras #F5F8FC e tinta #10213F. Verde floresta sugerido não substitui a marca já aprovada.
- Tipografia: Inter existente; display com peso 600, tracking negativo e linhas curtas; corpo 16–18px; legendas 12px. Sem fonte externa nova.
- Layout: abertura navy editorial assimétrica; demonstração real como protagonista; seções claras com linhas divisórias, alternando comparações, módulos e cenas de uso. Evitar 28 blocos de cards idênticos.
- Assinatura: uma conversa acompanhada pelo painel real de demonstração — pedido e registro vistos juntos. Simulações sempre identificadas.
- Movimento: transições curtas nas escolhas; sem parallax obrigatório, autoplay ou dependências novas; reduced-motion preservado.

## Limites comerciais
Preços, períodos e entitlements continuam em `listPublicPlans`, sem alterações de valores. Configuração de uma chave não comprova homologação. WhatsApp, Pluggy, Google, Asaas e fiscal não terão CTA de operação real enquanto pendentes. Sem depoimentos fabricados, marcas bancárias sem contrato, trial de 14 dias presumido ou instalação de rastreadores.

## Fonte comercial
`src/lib/marketing/catalog.ts`: módulo, benefício, disponibilidade, dependências, demonstração e CTA. Recursos com código testado mas sem homologação autenticada serão apresentados como Beta. Páginas comercial/recursos/FAQ devem reutilizar essa fonte; planos reais são uma fonte dinâmica complementar.

## Sequência de validação
1. Preservar alterações V5 (não descartar nem publicar como concluídas).
2. Inventário local; nova home, navegação acessível, catálogo e FAQ.
3. Capturas do `/demo` real, com dados fictícios e variantes existentes (não fabricar screenshots empresariais).
4. Preços do banco, rotas e CTAs; preservar contexto de plano e UTM sem rastreamento externo.
5. Testes unitários, lint, tipos, build, E2E e inspeção em 320/375/390/430/768/1024/1440/1920 px.
6. Performance só com medição; se Lighthouse não estiver instalado, registrar impedimento, sem inventar nota.

## Checkpoint V5
Revisão independente falhou por limite da API. Revisão local corrigiu quatro falhas de aprovação (canal, workspace, vínculo revogado e criação atômica). Pipeline anterior: 762 Vitest, 52 E2E. Notificações de resultado adicionadas depois: 24 testes dirigidos passaram; nova migration ainda não aplicada em produção. Central administrativa ainda requer revisão de autorização granular. Não publicar V5 como integralmente concluída.

## Entregue nesta passada (30/11/2026, 21h)
- Home reescrita (`src/app/(site)/page.tsx`): abertura navy com prévia de conversa por abas (simulação rotulada), faixa de benefícios,
  antes/depois, WhatsApp com status "Em homologação" e os 5 passos do número único, assessores lidos do catálogo real
  (`AGENTS`, status Beta/Beta parcial/Em breve), ecossistema por módulo a partir de `catalog.ts` com status por item, briefing
  ilustrativo, família e empresa, perfis, instalação PWA (iPhone/Android), segurança só com controles implementados, prévia dos
  planos lida do banco (`listPublicPlans`) e 30 perguntas frequentes.
- Cabeçalho com navegação desktop a partir de 1024 px e menu mobile acessível (aria-expanded, Esc devolve o foco); rodapé em 4 colunas
  com link para a Código Base. Nenhum preço, trial, depoimento, logo de banco ou métrica inventada.
- Sem rolagem horizontal em 320, 375, 390, 430, 768, 1024, 1440 e 1920 px, nos temas claro e escuro (`scripts/landing-audit.mjs`).

## Ainda não feito (V6)
Mega menu de funcionalidades; capturas reais do `/demo` como mídia da home; páginas /recursos e /planos com o novo visual;
alternância mensal/anual; eventos de analytics (sem rastreador instalado — exige autorização); medição Lighthouse/Core Web Vitals
(nenhuma nota registrada porque não foi medida); preservação de UTM no cadastro.
