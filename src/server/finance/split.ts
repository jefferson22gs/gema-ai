/**
 * Divisão de despesas compartilhadas e saldos entre membros (FAM-01). Puro e determinístico, em centavos inteiros:
 * a soma das partes é SEMPRE igual ao total, e a sobra de arredondamento vai para participantes em ordem estável
 * (id), nunca aleatória. A IA não calcula divisão: chama este módulo.
 */

export type SplitRule =
  | { mode: "equal"; members: string[] }
  | { mode: "exact"; shares: Record<string, number> }
  /** Pontos-base: 10000 = 100%. Evita ponto flutuante em percentuais como 33,33%. */
  | { mode: "percent"; basisPoints: Record<string, number> };

export interface Share {
  userId: string;
  cents: number;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function assertTotal(totalCents: number) {
  if (!Number.isInteger(totalCents) || totalCents <= 0) throw new Error("Valor da despesa inválido.");
}

function assertMembers(ids: string[]) {
  if (!ids.length) throw new Error("Informe ao menos um participante.");
  if (new Set(ids).size !== ids.length) throw new Error("Participante repetido.");
}

export function splitExpense(totalCents: number, rule: SplitRule): Share[] {
  assertTotal(totalCents);
  if (rule.mode === "equal") {
    const ids = [...rule.members];
    assertMembers(ids);
    ids.sort(byId);
    const base = Math.floor(totalCents / ids.length);
    const rest = totalCents - base * ids.length;
    return ids.map((userId, i) => ({ userId, cents: base + (i < rest ? 1 : 0) }));
  }
  if (rule.mode === "exact") {
    const ids = Object.keys(rule.shares);
    assertMembers(ids);
    for (const id of ids) {
      const v = rule.shares[id];
      if (!Number.isInteger(v) || v < 0) throw new Error("Valor de participante inválido.");
    }
    const sum = ids.reduce((t, id) => t + rule.shares[id], 0);
    if (sum !== totalCents) throw new Error(`As partes devem somar o total (faltam ${totalCents - sum} centavos).`);
    return ids.sort(byId).map((userId) => ({ userId, cents: rule.shares[userId] }));
  }
  const ids = Object.keys(rule.basisPoints).sort(byId);
  assertMembers(ids);
  for (const id of ids) {
    const v = rule.basisPoints[id];
    if (!Number.isInteger(v) || v < 0 || v > 10000) throw new Error("Percentual inválido.");
  }
  if (ids.reduce((t, id) => t + rule.basisPoints[id], 0) !== 10000) throw new Error("Os percentuais devem somar 100%.");
  // Método do maior resto (Hamilton): piso de cada parte, sobra para os maiores restos (empate: menor id).
  const raw = ids.map((userId) => ({ userId, exact: totalCents * rule.basisPoints[userId] }));
  const shares = raw.map((r) => ({ userId: r.userId, cents: Math.floor(r.exact / 10000), rem: r.exact % 10000 }));
  let left = totalCents - shares.reduce((t, s) => t + s.cents, 0);
  for (const s of [...shares].sort((a, b) => b.rem - a.rem || byId(a.userId, b.userId))) {
    if (left <= 0) break;
    s.cents += 1;
    left -= 1;
  }
  return shares.map(({ userId, cents }) => ({ userId, cents }));
}

export interface SettlementLine {
  from: string;
  to: string;
  cents: number;
}

/** Saldo líquido por pessoa: positivo = tem a receber; negativo = deve. Soma sempre zero. */
export function balancesFrom(expenses: { paidBy: string; shares: Share[] }[], settlements: SettlementLine[]): Record<string, number> {
  const bal: Record<string, number> = {};
  const add = (id: string, v: number) => { bal[id] = (bal[id] ?? 0) + v; };
  for (const e of expenses) {
    add(e.paidBy, e.shares.reduce((t, s) => t + s.cents, 0));
    for (const s of e.shares) add(s.userId, -s.cents);
  }
  for (const s of settlements) {
    add(s.from, s.cents);
    add(s.to, -s.cents);
  }
  return bal;
}

/**
 * Acertos sugeridos: maior devedor paga o maior credor até zerar (guloso, no máximo n−1 pagamentos).
 * Empates resolvidos por id para que a sugestão seja sempre a mesma.
 */
export function suggestSettlements(balances: Record<string, number>): SettlementLine[] {
  const debtors = Object.entries(balances).filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v }));
  const creditors = Object.entries(balances).filter(([, v]) => v > 0).map(([id, v]) => ({ id, v }));
  const order = (a: { id: string; v: number }, b: { id: string; v: number }) => b.v - a.v || byId(a.id, b.id);
  const out: SettlementLine[] = [];
  debtors.sort(order);
  creditors.sort(order);
  while (debtors.length && creditors.length) {
    const d = debtors[0];
    const c = creditors[0];
    const cents = Math.min(d.v, c.v);
    out.push({ from: d.id, to: c.id, cents });
    d.v -= cents;
    c.v -= cents;
    if (!d.v) debtors.shift();
    if (!c.v) creditors.shift();
    debtors.sort(order);
    creditors.sort(order);
  }
  return out;
}
