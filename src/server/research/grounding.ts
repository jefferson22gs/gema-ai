/**
 * RES-01 — Pesquisa com fontes obrigatórias.
 *
 * O App Assessor só apresenta resultado de pesquisa quando cada afirmação vem amarrada a uma fonte devolvida pelo
 * PROVEDOR de busca (Gemini com grounding, ou outro contratado — BLK-04/BLK-13). O modelo não pode inventar link:
 * só valem URLs que vieram nos metadados de grounding, e o texto precisa citá-las. Sem fonte, a resposta é recusada.
 *
 * Esta camada é pura (sem rede) e testada. O provedor é injetado; o padrão é "não configurado".
 */
export interface GroundedSource {
  url: string;
  title: string | null;
}

export interface GroundedAnswer {
  text: string;
  /** Fontes que o PROVEDOR retornou (ex.: groundingMetadata.groundingChunks[].web). */
  sources: GroundedSource[];
  /** Trechos do texto atribuídos às fontes (índices em `sources`). Ex.: groundingSupports. */
  supports: { segment: string; sourceIndexes: number[] }[];
}

export type ResearchResult =
  | { status: "ok"; text: string; sources: GroundedSource[] }
  | { status: "refused"; reason: string }
  | { status: "not_configured"; reason: string };

export interface ResearchProvider {
  readonly name: string;
  search(question: string): Promise<GroundedAnswer | null>;
}

export class UnconfiguredResearchProvider implements ResearchProvider {
  readonly name = "none";
  async search(): Promise<null> {
    return null;
  }
}

const MIN_SUPPORTED_RATIO = 0.6;
const MAX_SOURCES = 8;

/** Só http(s), sem credenciais na URL, sem IP/localhost (fontes públicas). */
export function isPublicHttpUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false; // IPv4/IPv6 literal
  return host.includes(".");
}

/**
 * Decide se a resposta pode ser mostrada. Regras:
 * 1. Precisa haver ao menos uma fonte pública válida devolvida pelo provedor.
 * 2. A maior parte do texto (≥60%, por caracteres) precisa estar coberta por trechos atribuídos a fontes válidas.
 * 3. Qualquer URL escrita no texto que NÃO esteja entre as fontes do provedor ⇒ recusa (link inventado).
 */
export function validateGroundedAnswer(answer: GroundedAnswer | null): ResearchResult {
  if (!answer) return { status: "not_configured", reason: "Pesquisa na internet não configurada (exige provedor com fontes)." };
  const valid = answer.sources.map((s) => ({ ...s, ok: isPublicHttpUrl(s.url) }));
  const sources = valid.filter((s) => s.ok).slice(0, MAX_SOURCES).map(({ url, title }) => ({ url, title }));
  if (!sources.length) return { status: "refused", reason: "A pesquisa não trouxe fontes verificáveis; não vou responder sem fonte." };

  const text = answer.text.trim();
  if (!text) return { status: "refused", reason: "Resposta vazia." };
  const known = new Set(answer.sources.map((s) => s.url));
  const cited = text.match(/https?:\/\/[^\s)>\]]+/g) ?? [];
  const invented = cited.filter((u) => !known.has(u.replace(/[.,;:]+$/, "")));
  if (invented.length) return { status: "refused", reason: "A resposta citava link que não veio da pesquisa; descartada." };

  const supported = answer.supports
    .filter((s) => s.sourceIndexes.some((i) => valid[i]?.ok))
    .reduce((n, s) => n + s.segment.trim().length, 0);
  if (supported / text.length < MIN_SUPPORTED_RATIO) {
    return { status: "refused", reason: "Boa parte da resposta não tem fonte atribuída; não vou apresentar como pesquisa." };
  }
  return { status: "ok", text, sources };
}

export async function research(provider: ResearchProvider, question: string): Promise<ResearchResult> {
  const q = question.trim();
  if (q.length < 3) return { status: "refused", reason: "Pergunta muito curta." };
  return validateGroundedAnswer(await provider.search(q.slice(0, 500)));
}
