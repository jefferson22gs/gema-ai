/**
 * AG-03 — Ata/transcrição de reunião FORNECIDA pelo usuário → decisões e itens de ação (sem I/O, sem IA).
 *
 * O App Assessor não entra em reuniões nem grava ninguém: processa só o texto que o titular cola ou envia.
 * Esta camada é determinística e só reconhece o que está ESCRITO de forma explícita — marcadores comuns em atas
 * ("- [ ] tarefa", "Ação:", "TODO", "Decisão:", "Decidido:") e prazos em português ("até sexta", "até 15/12", "amanhã").
 * Resumo livre e itens implícitos ("fulano vai ver isso") dependem do modelo (BLK-04) e sempre passam por revisão.
 * Nada aqui grava: o resultado é uma PRÉVIA que o titular confirma antes de criar tarefas.
 */
export interface ActionItem {
  title: string;
  owner: string | null;
  /** AAAA-MM-DD já resolvido a partir de `today` (fuso do titular), ou null se não houver prazo explícito. */
  dueDate: string | null;
  line: number;
}

export interface MeetingMinutes {
  decisions: { text: string; line: number }[];
  actions: ActionItem[];
  /** Linhas com marcador de ação que não deu para aproveitar (ex.: vazias) — mostradas para revisão, nunca descartadas em silêncio. */
  ignored: { line: number; reason: string }[];
}

export const MAX_MINUTES_CHARS = 60_000;
const MAX_ITEMS = 50;

const WEEKDAYS: Record<string, number> = {
  domingo: 0, segunda: 1, "segunda-feira": 1, terca: 2, "terca-feira": 2, quarta: 3, "quarta-feira": 3,
  quinta: 4, "quinta-feira": 4, sexta: 5, "sexta-feira": 5, sabado: 6,
};

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Prazo explícito em português, relativo a `today` (AAAA-MM-DD no fuso do titular). Datas passadas viram o próximo ano. */
export function parseDueDate(text: string, today: string): string | null {
  const t = fold(text);
  if (/\bhoje\b/.test(t)) return today;
  if (/\bamanha\b/.test(t)) return addDays(today, 1);
  const wd = t.match(/\bate (?:a |o )?(domingo|segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado)\b/);
  if (wd) {
    const target = WEEKDAYS[wd[1]];
    const diff = (target - weekdayOf(today) + 7) % 7 || 7; // "até sexta" na sexta = próxima sexta
    return addDays(today, diff);
  }
  const dm = t.match(/\b(?:ate|prazo:?|para|vence:?)\s*(?:o dia |dia )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dm) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    let y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : Number(today.slice(0, 4));
    const candidate = (yy: number) => new Date(Date.UTC(yy, m - 1, d));
    let dt = candidate(y);
    if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null; // 31/02 etc.
    if (!dm[3] && dt.toISOString().slice(0, 10) < today) dt = candidate(++y);
    return dt.toISOString().slice(0, 10);
  }
  return null;
}

/** Responsável explícito: "(@Ana)", "Responsável: Ana", "Resp.: Ana", "— Ana" no fim. */
function extractOwner(text: string): { owner: string | null; rest: string } {
  const patterns = [
    /\s*\(?@([A-Za-zÀ-ÿ][\wÀ-ÿ.-]{0,40})\)?/,
    /\s*[(;,-]?\s*(?:respons[aá]vel|resp\.?)\s*:\s*([A-Za-zÀ-ÿ][\wÀ-ÿ .-]{0,40}?)\s*\)?\s*$/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return { owner: m[1].trim(), rest: text.replace(m[0], " ").trim() };
  }
  return { owner: null, rest: text };
}

/** Remove a expressão de prazo do título (o prazo vira campo próprio). */
function stripDue(text: string): string {
  return text
    .replace(/\s*[,;-]?\s*\b(?:at[eé]|prazo:?|para|vence:?)\s*(?:a |o |dia |o dia )?(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|domingo|segunda(?:-feira)?|ter[cç]a(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|s[aá]bado)\b/i, "")
    // Sem \b no fim: em JS, "ã" não é caractere de palavra e \b não casaria depois de "amanhã".
    .replace(/\s*[,;-]?\s*(?:^|\s)(?:hoje|amanh[aã])\.?$/i, "")
    .trim();
}

const ACTION = /^\s*(?:[-*•]\s*)?(?:\[\s?\]\s*|(?:a[çc][aã]o|acao|tarefa|todo|to-do|pend[eê]ncia|encaminhamento)\s*[:\-–]\s*)(.*)$/i;
const DECISION = /^\s*(?:[-*•]\s*)?(?:decis[aã]o|decidido|decidimos|aprovado)\s*[:\-–]\s*(.*)$/i;

export function parseMeetingMinutes(text: string, today: string): MeetingMinutes {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("today inválido");
  const out: MeetingMinutes = { decisions: [], actions: [], ignored: [] };
  const lines = text.slice(0, MAX_MINUTES_CHARS).replace(/\r/g, "").split("\n");
  lines.forEach((raw, i) => {
    const line = i + 1;
    const decision = raw.match(DECISION);
    if (decision) {
      const t = decision[1].trim().replace(/\s+/g, " ");
      if (t) out.decisions.push({ text: t.slice(0, 500), line });
      else out.ignored.push({ line, reason: "decisão sem texto" });
      return;
    }
    const action = raw.match(ACTION);
    if (!action) return;
    if (out.actions.length >= MAX_ITEMS) return void out.ignored.push({ line, reason: `mais de ${MAX_ITEMS} itens` });
    const { owner, rest } = extractOwner(action[1].trim());
    const dueDate = parseDueDate(rest, today);
    const title = stripDue(rest).replace(/\s+/g, " ").replace(/[\s.;,—–-]+$/, "").trim();
    if (!title) return void out.ignored.push({ line, reason: "item de ação sem descrição" });
    out.actions.push({ title: title.slice(0, 200), owner, dueDate, line });
  });
  return out;
}
