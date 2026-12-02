# Tours guiados

Implementação própria, sem biblioteca externa (mantém a CSP sem scripts de terceiros):
`src/components/admin/tour.tsx` (motor), `src/lib/admin/tours.ts` (conteúdo), `src/components/admin/welcome.tsx`.

## Como funciona
- Cada passo aponta para uma **âncora estável** `data-tour="<nome>"` (nunca classe CSS) e para a rota da tela
  (inclusive aba, ex.: `?aba=testes`). O tour navega até a tela, rola até o elemento e o destaca (spotlight).
- Controles: Próximo, Anterior, Pausar (Esc), Concluir; teclado ←/→/Esc; barra de progresso acessível.
- Se o elemento não aparecer em ~2,5 s (tela vazia, sem permissão, tamanho de tela), o passo mostra aviso e permite seguir.
- No celular o cartão fica na base da tela; `prefers-reduced-motion` desliga rolagem suave e transições.
- Progresso salvo no servidor por administrador (`admin_preferences.tour_progress`): pausado retoma do passo; concluído
  pode ser refeito. Boas-vindas aparecem uma vez (`welcome_seen_at`).
- **Segurança**: tours e o motor não chamam nenhuma operação; só gravam o próprio progresso. Ações sensíveis são
  explicadas, nunca executadas (teste em `tests/unit/admin-navigation.test.ts`).

## Cobertura
- Tour inicial com os 18 tópicos (sidebar, visão executiva, faturamento, clientes, assinaturas, testes, ações rápidas,
  WhatsApp, integrações, agentes, custos, alertas, monitoramento, segurança, landing page, busca, configurações, Academy).
- Um tour por tela do menu (teste garante que nenhuma tela fica sem tour) — 24 tours.
- Teste garante que toda âncora usada existe no código e que toda rota de passo existe.

## Adicionar um passo
1. Marque o elemento com `data-tour="nome"` (ou `tour="nome"` nos componentes `Section`, `Kpi`, `AdminTable`, `TabNav`).
2. Acrescente o passo em `TOURS[rota]` com título, explicação, “como fazer” e “cuidado”.
3. `npx vitest run tests/unit/admin-navigation.test.ts`.
