/**
 * Propostas comerciais e pipeline do CRM (BIZ-01). Puro e determinístico, em centavos inteiros.
 * Quantidade em milésimos (1000 = 1 unidade; "1,5" hora = 1500) para aceitar frações sem ponto flutuante.
 * Total da linha = quantidade × preço unitário, arredondado meio-para-cima no centavo (mesma fórmula conferida
 * no banco por public.crm_set_proposal_items). A IA nunca calcula total de proposta: chama este módulo.
 */

export const MAX_ITEMS = 100;
export const MAX_QUANTITY_MILLI = 1_000_000_000; // 1 milhão de unidades
export const MAX_UNIT_PRICE_CENTS = 100_000_000_000; // R$ 1 bilhão
/** Teto por linha (R$ 100 bilhões): 100 linhas somam no máximo 10^15, dentro de Number.MAX_SAFE_INTEGER. */
export const MAX_LINE_TOTAL_CENTS = 10_000_000_000_000;

export type ProposalStatus = "draft" | "sent" | "accepted" | "rejected" | "expired";

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "Rascunho", sent: "Enviada", accepted: "Aceita", rejected: "Recusada", expired: "Expirada",
};

export interface ProposalItemInput {
  description: string;
  quantityMilli: number;
  unitPriceCents: number;
}

export interface ProposalTotals {
  lines: number[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

/** "2" → 2000; "1,5" → 1500; "0,125" → 125. Até 3 casas decimais; null para inválido ou não positivo. */
export function parseQuantityMilli(input: string): number | null {
  const s = input.trim().replace(/\s/g, "");
  if (!/^\d+([.,]\d{1,3})?$/.test(s)) return null;
  const [int, frac = ""] = s.split(/[.,]/);
  const milli = Number(int) * 1000 + Number(frac.padEnd(3, "0"));
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > MAX_QUANTITY_MILLI) return null;
  return milli;
}

export function formatQuantity(milli: number): string {
  const int = Math.floor(milli / 1000);
  const frac = milli % 1000;
  return frac ? `${int},${String(frac).padStart(3, "0").replace(/0+$/, "")}` : String(int);
}

/** Total da linha com BigInt (quantidade × preço passa de 2^53 nos limites) e arredondamento meio-para-cima. */
export function lineTotalCents(quantityMilli: number, unitPriceCents: number): number {
  if (!Number.isInteger(quantityMilli) || quantityMilli <= 0 || quantityMilli > MAX_QUANTITY_MILLI) throw new Error("Quantidade inválida.");
  if (!Number.isInteger(unitPriceCents) || unitPriceCents < 0 || unitPriceCents > MAX_UNIT_PRICE_CENTS) throw new Error("Preço unitário inválido.");
  const total = (BigInt(quantityMilli) * BigInt(unitPriceCents) + BigInt(500)) / BigInt(1000);
  if (total > BigInt(MAX_LINE_TOTAL_CENTS)) throw new Error("Total do item acima do limite permitido.");
  return Number(total);
}

export function proposalTotals(items: ProposalItemInput[], discountCents = 0): ProposalTotals {
  if (items.length > MAX_ITEMS) throw new Error(`No máximo ${MAX_ITEMS} itens por proposta.`);
  for (const it of items) {
    const d = it.description.trim();
    if (!d || d.length > 300) throw new Error("Descrição do item obrigatória (até 300 caracteres).");
  }
  const lines = items.map((it) => lineTotalCents(it.quantityMilli, it.unitPriceCents));
  const subtotal = lines.reduce((t, v) => t + v, 0);
  if (!Number.isInteger(discountCents) || discountCents < 0) throw new Error("Desconto inválido.");
  if (discountCents > subtotal) throw new Error("O desconto não pode ser maior que o subtotal.");
  return { lines, subtotalCents: subtotal, discountCents, totalCents: subtotal - discountCents };
}

/** Transições permitidas (as mesmas do gatilho no banco). Aceita/recusada são finais; expirada pode virar rascunho (reemissão). */
const TRANSITIONS: Record<ProposalStatus, ProposalStatus[]> = {
  draft: ["sent", "expired"],
  sent: ["accepted", "rejected", "expired", "draft"],
  accepted: [],
  rejected: [],
  expired: ["draft"],
};

export function canTransition(from: ProposalStatus, to: ProposalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function nextStatuses(from: ProposalStatus): ProposalStatus[] {
  return [...TRANSITIONS[from]];
}

/** Status exibido: proposta enviada (ou rascunho) com validade vencida aparece como expirada. Datas "YYYY-MM-DD". */
export function effectiveProposalStatus(status: ProposalStatus, validUntil: string, today: string): ProposalStatus {
  if ((status === "sent" || status === "draft") && validUntil < today) return "expired";
  return status;
}

// ---------------------------------------------------------------- Pipeline

export type StageOutcome = "open" | "won" | "lost";

export interface PipelineStage {
  id: string;
  name: string;
  position: number;
  outcome: StageOutcome;
}

export interface PipelineOpportunity {
  id: string;
  stageId: string;
  amountCents: number;
}

export interface PipelineColumn<O extends PipelineOpportunity> {
  stage: PipelineStage;
  opportunities: O[];
  count: number;
  totalCents: number;
}

export interface PipelineSummary<O extends PipelineOpportunity> {
  columns: PipelineColumn<O>[];
  openCents: number;
  wonCents: number;
  lostCents: number;
  /** Taxa de conversão em pontos-base (ganhas / fechadas); null sem negócios fechados. */
  winRateBp: number | null;
}

/** Agrupa oportunidades por estágio (ordem por posição, depois nome) e soma valores por resultado do estágio. */
export function pipelineSummary<O extends PipelineOpportunity>(stages: PipelineStage[], opportunities: O[]): PipelineSummary<O> {
  const ordered = [...stages].sort((a, b) => a.position - b.position || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const byStage = new Map<string, O[]>(ordered.map((s) => [s.id, []]));
  for (const o of opportunities) byStage.get(o.stageId)?.push(o);
  let openCents = 0, wonCents = 0, lostCents = 0, won = 0, lost = 0;
  const columns = ordered.map((stage) => {
    const opps = byStage.get(stage.id) ?? [];
    const totalCents = opps.reduce((t, o) => t + o.amountCents, 0);
    if (stage.outcome === "open") openCents += totalCents;
    else if (stage.outcome === "won") { wonCents += totalCents; won += opps.length; }
    else { lostCents += totalCents; lost += opps.length; }
    return { stage, opportunities: opps, count: opps.length, totalCents };
  });
  const closed = won + lost;
  return { columns, openCents, wonCents, lostCents, winRateBp: closed ? Math.round((won * 10000) / closed) : null };
}
