# Owner Control Center — Manual do proprietário

Painel: https://appassessor.com.br/super-admin · Produto App Assessor · Código Base.

## 1. Entrar
- Use a conta de Owner (papel `super_admin`). Se a política de 2 fatores estiver ligada, o painel exige o código.
- No primeiro acesso aparece “Bem-vindo à sua central de comando” com três opções: tour completo, explorar sozinho ou Academy.
- O ícone **?** no topo e o botão **Como utilizar esta tela?** abrem o tour da página atual a qualquer momento.

## 2. Organização
Menu lateral em 8 categorias (mapa completo em `NAVIGATION_MAP.md`). Recolha o menu no rodapé; no celular ele abre pelo ☰.
Favoritos: botão **Favoritar** no cabeçalho de cada tela (guardado só neste navegador). Busca **Ctrl+K**: procura telas e
configurações, nunca dados de clientes.

## 3. O que significa cada número
| Termo | Definição |
|---|---|
| Usuário | Pessoa com login (conta no Supabase Auth). |
| Workspace | Espaço de dados: pessoal (1 por usuário), família ou empresa. Um usuário pode ter vários. |
| Cliente | Usuário com workspace pessoal; é onde fica a assinatura. |
| Assinante ativo | Assinatura `active` (paga). Cortesia aparece separada e não conta como receita. |
| Em teste | Assinatura `trialing` com teste vigente. |
| MRR | Soma do preço mensal das assinaturas pagas ativas. ARR = MRR × 12. |
| Receita recebida | Pagamentos de assinatura confirmados no período. |
| Conversão | Assinaturas pagas iniciadas no período ÷ cadastros do período. |
| Churn | Cancelamentos do período ÷ assinaturas existentes no início. |
| “sem dados” | Não há base para calcular. O painel nunca mostra zero inventado. |

## 4. Rotina sugerida
1. **Visão geral**: período, indicadores, saúde operacional e **Central de atenção** (só o que pede ação).
2. **Clientes**: busque, abra o perfil 360° e aja (estender teste, cortesia, suspender, reativar, revogar sessões).
   Toda ação pede justificativa (mín. 10 caracteres) e a palavra CONFIRMAR, e fica na auditoria do cliente.
3. **Assinaturas**: ativas, testes, pagamentos, inadimplência, cortesias. Mudança de preço é versionada e vale só para
   novas assinaturas — contratos existentes não mudam e nada é cobrado retroativamente.
4. **Monitoramento**: filas, notificações, webhooks e IA. Rejeição de webhook por assinatura inválida normalmente é a
   segurança funcionando.

## 5. Limites de privacidade
O painel mostra só metadados. Finanças, documentos, contatos, memórias e conversas dos assinantes não são exibidos.
Acesso a dados de uma conta só existe via chamado autorizado pelo titular, por tempo limitado, com justificativa e
auditoria (Central de Conversas).

## 6. O que o painel não faz sozinho
- Não cobra clientes, não paga comissões, não envia mensagens a clientes e não muda contratos existentes.
- Chaves de API ficam nas variáveis do servidor (Vercel). O painel orienta, mas não armazena nem exibe segredos.
- Tours e o playground de IA nunca executam operações reais.

Ver também: `ADMIN_PERMISSIONS.md`, `INTEGRATIONS_GUIDE.md`, `GUIDED_TOURS.md`, `ACADEMY.md`, `PRODUCTION_CHECKLIST.md`.
