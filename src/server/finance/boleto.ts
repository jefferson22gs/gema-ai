/**
 * Linha digitável de boleto (padrão FEBRABAN) — funções PURAS, sem I/O.
 *
 * - Bancário (47 dígitos): campos 1–3 com DV módulo 10, campo 4 = DV geral (módulo 11) do código de barras,
 *   campo 5 = fator de vencimento (4) + valor em centavos (10).
 * - Arrecadação/convênio (48 dígitos, começa com 8): 4 blocos de 11 (10 + DV). O 3º dígito define o módulo
 *   (6/7 ⇒ 10; 8/9 ⇒ 11) e se o valor é em reais (6/8) ou referência (7/9, sem valor monetário).
 *
 * Nada aqui decide pagar ou lançar: o resultado só alimenta uma SUGESTÃO que o titular confirma.
 */

export type BoletoKind = "bancario" | "arrecadacao";

export interface ParsedBoleto {
  kind: BoletoKind;
  /** Linha digitável só com dígitos (47 ou 48). */
  digitableLine: string;
  /** Código de barras equivalente (44 dígitos). */
  barcode: string;
  /** Banco emissor (bancário) — 3 dígitos. */
  bankCode: string | null;
  /** Valor em centavos; null quando a linha não traz valor (zero ou referência). */
  amountCents: number | null;
  /** Vencimento AAAA-MM-DD; null quando a linha não traz (fator 0000 ou arrecadação). */
  dueDate: string | null;
}

export type BoletoParseResult = { ok: true; boleto: ParsedBoleto } | { ok: false; error: string };

const onlyDigits = (s: string) => s.replace(/\D/g, "");

/** Módulo 10 FEBRABAN: pesos 2,1,2,1… da direita; soma os dígitos dos produtos. */
export function mod10(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    let p = Number(digits[i]) * weight;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    sum += p;
    weight = weight === 2 ? 1 : 2;
  }
  return (10 - (sum % 10)) % 10;
}

function mod11Sum(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  return sum;
}

/** DV geral do código de barras bancário (pesos 2–9): resultado 0, 10 ou 11 vira 1. */
export function mod11Bancario(digits: string): number {
  const dv = 11 - (mod11Sum(digits) % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/** Módulo 11 da arrecadação (pesos 2–9): resto 0 ou 1 ⇒ 0; resto 10 ⇒ 1. */
export function mod11Arrecadacao(digits: string): number {
  const r = mod11Sum(digits) % 11;
  return r === 0 || r === 1 ? 0 : 11 - r;
}

const DAY_MS = 86_400_000;
const BASE_1997 = Date.UTC(1997, 9, 7);
/** A partir de 22/02/2025 o fator reinicia em 1000 (FEBRABAN): 1000 = 2025-02-22 ⇒ base 2022-05-29. */
const BASE_2022 = Date.UTC(2022, 4, 29);

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Converte o fator de vencimento em data. Como o fator foi reiniciado em 2025, o mesmo número aponta para
 * duas datas (ciclo antigo e novo): vale a mais próxima da data de referência (ex.: data do e-mail).
 */
export function dueDateFromFactor(factor: number, referenceDate: string): string | null {
  if (!Number.isInteger(factor) || factor <= 0) return null;
  const candidates = [BASE_1997 + factor * DAY_MS];
  if (factor >= 1000) candidates.push(BASE_2022 + factor * DAY_MS);
  const ref = Date.parse(`${referenceDate}T00:00:00Z`);
  if (Number.isNaN(ref)) return isoDay(candidates.at(-1)!);
  candidates.sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref));
  return isoDay(candidates[0]);
}

function parseBancario(line: string, referenceDate: string): BoletoParseResult {
  const f1 = line.slice(0, 10);
  const f2 = line.slice(10, 21);
  const f3 = line.slice(21, 32);
  const generalDv = line.slice(32, 33);
  const f5 = line.slice(33, 47);
  if (mod10(f1.slice(0, 9)) !== Number(f1[9])) return { ok: false, error: "Dígito verificador do campo 1 não confere." };
  if (mod10(f2.slice(0, 10)) !== Number(f2[10])) return { ok: false, error: "Dígito verificador do campo 2 não confere." };
  if (mod10(f3.slice(0, 10)) !== Number(f3[10])) return { ok: false, error: "Dígito verificador do campo 3 não confere." };
  const freeField = f1.slice(4, 9) + f2.slice(0, 10) + f3.slice(0, 10);
  const barcode = f1.slice(0, 4) + generalDv + f5 + freeField;
  const withoutDv = barcode.slice(0, 4) + barcode.slice(5);
  if (mod11Bancario(withoutDv) !== Number(generalDv)) return { ok: false, error: "Dígito verificador geral não confere." };
  const factor = Number(f5.slice(0, 4));
  const cents = Number(f5.slice(4));
  return {
    ok: true,
    boleto: {
      kind: "bancario",
      digitableLine: line,
      barcode,
      bankCode: f1.slice(0, 3),
      amountCents: cents > 0 ? cents : null,
      dueDate: dueDateFromFactor(factor, referenceDate),
    },
  };
}

function parseArrecadacao(line: string): BoletoParseResult {
  const blocks = [0, 1, 2, 3].map((i) => line.slice(i * 12, i * 12 + 12));
  const valueId = line[2];
  if (!"6789".includes(valueId)) return { ok: false, error: "Identificador de valor inválido na arrecadação." };
  const dvOf = valueId === "6" || valueId === "7" ? mod10 : mod11Arrecadacao;
  for (let i = 0; i < 4; i++) {
    if (dvOf(blocks[i].slice(0, 11)) !== Number(blocks[i][11])) return { ok: false, error: `Dígito verificador do bloco ${i + 1} não confere.` };
  }
  const barcode = blocks.map((b) => b.slice(0, 11)).join("");
  if (dvOf(barcode.slice(0, 3) + barcode.slice(4)) !== Number(barcode[3])) return { ok: false, error: "Dígito verificador geral não confere." };
  const cents = Number(barcode.slice(4, 15));
  return {
    ok: true,
    boleto: {
      kind: "arrecadacao",
      digitableLine: line,
      barcode,
      bankCode: null,
      // 7/9 = valor de referência (quantidade/índice), não dinheiro.
      amountCents: (valueId === "6" || valueId === "8") && cents > 0 ? cents : null,
      dueDate: null,
    },
  };
}

/** Valida e decodifica uma linha digitável (aceita pontos/espaços). `referenceDate` = AAAA-MM-DD. */
export function parseDigitableLine(input: string, referenceDate: string): BoletoParseResult {
  const line = onlyDigits(input);
  if (line.length === 47) {
    if (line[0] === "8") return { ok: false, error: "Linha de 47 dígitos não pode começar com 8." };
    return parseBancario(line, referenceDate);
  }
  if (line.length === 48) {
    if (line[0] !== "8") return { ok: false, error: "Linha de arrecadação (48 dígitos) começa com 8." };
    return parseArrecadacao(line);
  }
  return { ok: false, error: "A linha digitável deve ter 47 (bancário) ou 48 (arrecadação) dígitos." };
}

/** Formata para exibição: bancário `AAAAA.AAAAA BBBBB.BBBBBB CCCCC.CCCCCC D EEEEEEEEEEEEEE`; arrecadação em 4 blocos. */
export function formatDigitableLine(line: string): string {
  const d = onlyDigits(line);
  if (d.length === 47) return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
  if (d.length === 48) return [0, 1, 2, 3].map((i) => `${d.slice(i * 12, i * 12 + 11)}-${d[i * 12 + 11]}`).join(" ");
  return d;
}

/**
 * Procura linhas digitáveis VÁLIDAS (DV confere) num texto livre (assunto, corpo, texto de PDF).
 * Sequências de dígitos separadas por ponto/espaço/hífen são juntadas; só 47/48 dígitos com DV válido contam,
 * o que elimina telefones, CPFs e números de pedido.
 */
export function findBoletos(text: string, referenceDate: string, max = 5): ParsedBoleto[] {
  const found = new Map<string, ParsedBoleto>();
  const runs = text.match(/\d[\d.\s-]{38,200}\d/g) ?? [];
  for (const run of runs) {
    const digits = onlyDigits(run);
    // Janela deslizante: a sequência pode trazer dígitos vizinhos (ex.: "Linha: 1 2345…").
    for (const size of [47, 48]) {
      for (let start = 0; start + size <= digits.length; start++) {
        const r = parseDigitableLine(digits.slice(start, start + size), referenceDate);
        if (r.ok && !found.has(r.boleto.digitableLine)) {
          found.set(r.boleto.digitableLine, r.boleto);
          if (found.size >= max) return [...found.values()];
        }
      }
    }
  }
  return [...found.values()];
}

/** Valor "R$ 1.234,56" próximo de "valor"/"total" no texto (fallback quando a linha não traz valor). */
export function findAmountCents(text: string): number | null {
  const m = text.match(/(?:valor(?:\s+(?:do\s+documento|cobrado|total|a\s+pagar))?|total(?:\s+a\s+pagar)?)\s*:?\s*R\$\s*([\d.]{1,11},\d{2})/i);
  if (!m) return null;
  const cents = Number(m[1].replace(/\./g, "").replace(",", ""));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Vencimento "dd/mm/aaaa" próximo de "vencimento"/"vence" no texto (fallback). */
export function findDueDate(text: string): string | null {
  const m = text.match(/venc(?:imento|e(?:\s+em)?)\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const iso = `${yyyy}-${mm}-${dd}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(t) && isoDay(t) === iso ? iso : null;
}
