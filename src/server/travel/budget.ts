/**
 * Orçamento de viagem: planejado por categoria x gasto real (lançamentos vinculados à viagem).
 * Funções puras e determinísticas, sempre em centavos inteiros — a IA nunca calcula estes valores.
 */

export const TRIP_CATEGORIES = ["transport", "lodging", "food", "activities", "shopping", "insurance", "other"] as const;
export type TripCategory = (typeof TRIP_CATEGORIES)[number];

export const TRIP_CATEGORY_LABEL: Record<TripCategory, string> = {
  transport: "Transporte e passagens",
  lodging: "Hospedagem",
  food: "Alimentação",
  activities: "Passeios e ingressos",
  shopping: "Compras",
  insurance: "Seguro e documentos",
  other: "Outros",
};

export function isTripCategory(v: unknown): v is TripCategory {
  return typeof v === "string" && (TRIP_CATEGORIES as readonly string[]).includes(v);
}

export interface PlannedLine {
  category: TripCategory;
  plannedCents: number;
}

/** Lançamento vinculado: despesa soma; estorno (refund) abate do gasto da categoria. */
export interface SpentEntry {
  category: TripCategory;
  amountCents: number;
  kind: "expense" | "refund";
}

export type BudgetLineStatus = "unplanned" | "ok" | "warning" | "over";

export interface BudgetLine {
  category: TripCategory;
  plannedCents: number;
  spentCents: number;
  /** planejado − gasto (negativo quando estourou). */
  remainingCents: number;
  /** Percentual consumido (inteiro, arredondado para baixo); null sem planejamento. */
  percentUsed: number | null;
  status: BudgetLineStatus;
}

export interface BudgetSummary {
  lines: BudgetLine[];
  plannedCents: number;
  spentCents: number;
  remainingCents: number;
  percentUsed: number | null;
  status: BudgetLineStatus;
}

/** A partir deste percentual consumido a categoria fica em alerta. */
export const WARNING_PERCENT = 80;

function assertCents(v: number, what: string, allowZero = true): void {
  if (!Number.isSafeInteger(v) || v < 0 || (!allowZero && v === 0)) {
    throw new RangeError(`${what} deve ser um inteiro de centavos ${allowZero ? "não negativo" : "positivo"}`);
  }
}

function statusOf(planned: number, spent: number): { percentUsed: number | null; status: BudgetLineStatus } {
  if (planned === 0) return { percentUsed: null, status: spent > 0 ? "unplanned" : "ok" };
  // Divisão inteira: sem ponto flutuante (planned ≤ 1e11 e spent ≤ 2^53/100 mantêm o produto seguro).
  const percentUsed = spent <= 0 ? 0 : Math.floor((spent * 100) / planned);
  const status: BudgetLineStatus = spent > planned ? "over" : percentUsed >= WARNING_PERCENT ? "warning" : "ok";
  return { percentUsed, status };
}

/**
 * Consolida planejado x real por categoria. Categorias aparecem na ordem de TRIP_CATEGORIES e só quando
 * têm planejamento ou gasto. Estornos podem zerar o gasto da categoria, mas nunca o deixam negativo.
 */
export function computeTripBudget(planned: PlannedLine[], spent: SpentEntry[]): BudgetSummary {
  const plannedBy = new Map<TripCategory, number>();
  for (const p of planned) {
    if (!isTripCategory(p.category)) throw new RangeError(`categoria inválida: ${String(p.category)}`);
    assertCents(p.plannedCents, "planejado");
    if (plannedBy.has(p.category)) throw new RangeError(`categoria repetida no planejamento: ${p.category}`);
    plannedBy.set(p.category, p.plannedCents);
  }
  const spentBy = new Map<TripCategory, number>();
  for (const s of spent) {
    if (!isTripCategory(s.category)) throw new RangeError(`categoria inválida: ${String(s.category)}`);
    assertCents(s.amountCents, "valor do lançamento", false);
    const sign = s.kind === "refund" ? -1 : 1;
    spentBy.set(s.category, (spentBy.get(s.category) ?? 0) + sign * s.amountCents);
  }

  const lines: BudgetLine[] = [];
  for (const category of TRIP_CATEGORIES) {
    if (!plannedBy.has(category) && !spentBy.has(category)) continue;
    const plannedCents = plannedBy.get(category) ?? 0;
    const spentCents = Math.max(0, spentBy.get(category) ?? 0);
    lines.push({ category, plannedCents, spentCents, remainingCents: plannedCents - spentCents, ...statusOf(plannedCents, spentCents) });
  }
  const plannedCents = lines.reduce((a, l) => a + l.plannedCents, 0);
  const spentCents = lines.reduce((a, l) => a + l.spentCents, 0);
  return { lines, plannedCents, spentCents, remainingCents: plannedCents - spentCents, ...statusOf(plannedCents, spentCents) };
}

/**
 * Divide um total entre N pessoas sem perder centavos: as primeiras `total % n` partes recebem 1 centavo a mais.
 * Ex.: 10000 / 3 → [3334, 3333, 3333].
 */
export function splitPerPerson(totalCents: number, people: number): number[] {
  assertCents(totalCents, "total");
  if (!Number.isSafeInteger(people) || people < 1 || people > 100) throw new RangeError("número de pessoas inválido");
  const base = Math.floor(totalCents / people);
  const rest = totalCents - base * people;
  return Array.from({ length: people }, (_, i) => base + (i < rest ? 1 : 0));
}
