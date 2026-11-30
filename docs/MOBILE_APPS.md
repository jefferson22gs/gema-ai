# Aplicativos nativos (APP-01) — preparação

**Status:** preparado (configuração + checklist). **Nenhum build nativo foi gerado nem publicado.**
Bloqueio: BLK-12 — contas Google Play e Apple Developer, máquina macOS com Xcode para iOS, domínio de produção.

## Estratégia

O GEMA AI já é um PWA instalável (`public/manifest.webmanifest`, `public/sw.js`, barra mobile, push por aparelho).
O app nativo é um **wrapper Capacitor** que abre o app web hospedado (`server.url`), sem duplicar código nem lógica:

- Toda regra de negócio, RLS e aprovação continua no servidor. O wrapper não guarda dados financeiros localmente.
- Atualizações do produto chegam sem nova versão na loja (só o shell nativo é publicado).
- Risco conhecido: a Apple (diretriz 4.2 — "minimum functionality") pode recusar apps que são apenas um site. Antes
  de enviar para a App Store, avaliar recursos nativos que agreguem valor real (notificações nativas, compartilhar
  arquivo com o GEMA pelo menu do sistema, biometria para reabrir o app). Decisão de produto, não técnica.

## Configuração no repositório

`capacitor.config.json` (raiz):

| Campo | Valor | Por quê |
|---|---|---|
| `appId` | `br.com.codigobase.gemaai` | Identificador reverso do domínio da Código Base. **Confirmar antes do 1º envio: não pode mudar depois de publicado.** |
| `server.url` | `https://REPLACE_WITH_PRODUCTION_DOMAIN/app` | Placeholder deliberado: o domínio de produção ainda não está definido (DNS exige aprovação). Build com o placeholder não funciona — de propósito. |
| `server.cleartext` | `false` | Só HTTPS. |
| `allowNavigation` | vazio | O WebView não navega para domínios de terceiros (OAuth Google e Open Finance abrem no navegador do sistema). |
| `android.webContentsDebuggingEnabled` | `false` | Sem depuração remota em produção. |
| `ios.limitsNavigationsToAppBoundDomains` | `true` | App-Bound Domains (WKWebView): restringe navegação ao domínio do app. |

## Passos para gerar os builds (quando o BLK-12 for resolvido)

Exigem confirmação do responsável (instalação de dependências e contas pagas):

1. `npm i -D @capacitor/cli && npm i @capacitor/core @capacitor/android @capacitor/ios` (versões estáveis vigentes).
2. Trocar `server.url` pelo domínio de produção e confirmar `appId`.
3. Android: `npx cap add android` → abrir no Android Studio → assinar com keystore própria (guardar fora do repositório)
   → AAB para a Play Console (faixa de teste interno primeiro).
4. iOS (macOS + Xcode): `npx cap add ios` → configurar `WKAppBoundDomains` no `Info.plist` com o domínio de produção
   → assinar com o time da Apple Developer → TestFlight.
5. Push nativo (opcional): `@capacitor/push-notifications` + FCM/APNs. O push web atual (VAPID) não funciona dentro do
   WebView do iOS.

## Requisitos das lojas (checklist)

| Item | Google Play | App Store | Situação |
|---|---|---|---|
| Conta de desenvolvedor | Play Console (taxa única) | Apple Developer Program (anual) | BLK-12 |
| Política de privacidade pública | Obrigatória | Obrigatória | Minuta em `/privacidade`; revisão jurídica (BLK-11) |
| Exclusão de conta dentro do app | Exigida (Play: link e no app) | Exigida (diretriz 5.1.1(v)) | **Atende**: Configurações → Excluir conta |
| Declaração de dados coletados | Data safety form | Privacy Nutrition Labels | Preencher a partir de `docs/LGPD.md` seção 1 |
| Login com terceiros | — | Se houver login social, oferecer "Sign in with Apple" (diretriz 4.8) | Hoje: e-mail/senha + Google ⇒ **exige Sign in with Apple no iOS** ou remover o Google no iOS |
| Conteúdo financeiro | Declaração de app financeiro; não é instituição financeira | Diretriz 3.1 (sem venda de conteúdo digital fora do IAP) | Assinatura do SaaS: avaliar se a venda dentro do app exigiria compra no app (IAP) — decisão comercial |
| Conta de teste para revisão | Necessária | Necessária | Criar usuário de demonstração em staging com dados fictícios |
| Ícones e capturas | 512×512 + capturas | 1024×1024 + capturas por tamanho de tela | Ícones PWA existem em `public/icons/`; gerar tamanhos nativos |
| Idade/classificação | Questionário IARC | Questionário de classificação | Preencher |

## O que NÃO foi feito (e por quê)

- Nenhuma dependência Capacitor instalada e nenhuma pasta `android/`/`ios/` gerada: exigem SDKs locais, contas pagas
  e o domínio de produção; gerar agora criaria artefatos inválidos.
- Nenhum envio às lojas: publicação comercial exige aprovação explícita do responsável (prompt V4, seção 12).
