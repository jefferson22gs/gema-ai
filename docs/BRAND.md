# Identidade visual — App Assessor

**App Assessor** · *Seu assessor pessoal, financeiro e empresarial, sempre com você.* · appassessor.com.br · desenvolvido pela **Código Base**.
Rebranding aplicado em 30/11/2026 a partir do kit oficial `App Assessor/` (fora do git; ver `.gitignore`).

## Fonte única

| O quê | Onde |
|---|---|
| Nome, slogan, domínio, desenvolvedora, nome padrão da assistente, cores | `src/lib/brand.ts` (`BRAND`) |
| Tokens CSS (dark/light) | `src/app/globals.css` |
| Logotipo e símbolo (paths oficiais do kit) | `src/components/brand.tsx` (`Logo`, `BrandLogo`, `BrandMark`) |
| Logos SVG oficiais (todas as variações) | `public/brand/*.svg` |
| Ícones PWA/apple/maskable, favicon | `public/icons/*`, `src/app/favicon.ico` |
| Imagem Open Graph 1200×630 | `public/brand/og-image.png` |

## Paleta

| Token de marca | Hex | Uso |
|---|---|---|
| `--brand-navy` | #0B1F4B | fundo do tema escuro (derivados #07122B/#0E1F42), texto no claro, PWA `theme_color` |
| `--brand-primary` | #2563FF | botões em e-mail, logos, superfícies de marca |
| `--brand-sky` | #60A5FA | acento (`--gold`) no tema escuro |
| `--brand-green` | #22C55E | seta do símbolo, destaques de crescimento |
| `--brand-mint` | #86EFAC | sucesso no tema escuro |
| `--brand-surface` | #F3F4F6 | fundo do tema claro |
| `--brand-success-text` | #166534 | sucesso no tema claro |

**Nomes técnicos mantidos**: as classes/tokens `gold` (`text-gold`, `bg-gold`, `--gold`…) continuam existindo e agora
significam "acento de marca" (azul). Renomear 150+ usos não muda nada para o usuário e só arriscaria regressão.

**Acessibilidade (WCAG AA)**: no tema claro o acento de texto é #1F56E8 (5,37:1 sobre #F3F4F6) porque o azul oficial
#2563FF dá 4,43:1 — abaixo de 4,5:1 para texto. O #2563FF segue nos logos, ícones e áreas de marca. Contrastes medidos:
texto/fundo escuro 17,2:1; secundário 8,1:1; acento escuro 7,3:1; texto/fundo claro 14,6:1.

**Tipografia**: Inter (via `next/font`, variável `--font-inter`), fallback Arial. Mono: JetBrains Mono.

## Superfícies cobertas

Landing, login/cadastro (painel lateral com gradiente navy→azul), onboarding, painel, Super Admin, assistente/chat,
textos do WhatsApp, PWA (manifest, ícones, splash do Capacitor), e-mails transacionais (cabeçalho navy + slogan),
PDF de relatórios (rodapé e metadado Producer), metadados/SEO/Open Graph/Twitter, termos e privacidade, 404,
erro global, carregamento do painel, tela offline, temas claro e escuro.

## O que NÃO foi renomeado (de propósito)

- Tabelas, colunas, migrations publicadas, nomes de variáveis de ambiente, nome do pacote npm.
- Instância Evolution `gema-ai`, header `x-gema-signature`, `extendedProperties.gemaOrigin` do Google Agenda.
- `appId` do Capacitor `br.com.codigobase.gemaai` — trocar o id de loja impede atualizar um app já publicado; só com
  decisão do responsável antes da primeira publicação.
- Nome da assistente já gravado em `profiles.assistant_name` (o usuário pode tê-lo escolhido). Contas novas recebem
  "Assessora" (migration aditiva `20261130000901_assistant_default_name.sql`).
- Código de vínculo do WhatsApp: novo formato `APP-1234-5678`; o legado `GEMA-1234-5678` continua aceito para códigos
  emitidos antes do deploy.

## Pendências externas

- Domínio `appassessor.com.br` na Vercel e DNS na Cloudflare (inclusive DKIM/SPF do Resend): aguardam autorização.
- Remetente de e-mail sugerido: `App Assessor <no-reply@appassessor.com.br>` (depende do domínio verificado no Resend).
- `capacitor.config.json` mantém `REPLACE_WITH_PRODUCTION_DOMAIN` até o domínio estar ativo.
