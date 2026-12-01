/**
 * Identidade pública do produto (rebranding Appassessor, 30/11/2026).
 * Fonte única para textos de marca exibidos ao usuário: telas, metadados, e-mails, PDFs, WhatsApp.
 *
 * NÃO é usada para identificadores técnicos — tabelas, variáveis de ambiente, instância Evolution
 * (`gema-ai`), nomes de cookie, chaves de cache e IDs internos continuam como estão, de propósito.
 */
export const BRAND = {
  name: "App Assessor",
  slogan: "Seu assessor pessoal, financeiro e empresarial, sempre com você.",
  tagline: "Assessor executivo inteligente",
  developer: "Código Base",
  domain: "appassessor.com.br",
  /** Nome padrão da assistente de IA (orquestradora) quando o usuário não personalizou. */
  assistantName: "Assessora",
  colors: {
    navy: "#0B1F4B",
    primary: "#2563FF",
    sky: "#60A5FA",
    green: "#22C55E",
    mint: "#86EFAC",
    surface: "#F3F4F6",
    white: "#FFFFFF",
    successText: "#166534",
  },
} as const;

/** "App Assessor — Assessor executivo inteligente" (título padrão do site). */
export const BRAND_TITLE = `${BRAND.name} — ${BRAND.tagline}`;
