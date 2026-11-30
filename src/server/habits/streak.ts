import { addDaysToDateString } from "@/lib/time";

/**
 * Estatísticas de hábito (TSK-02), puras e determinísticas, sobre datas locais "AAAA-MM-DD".
 * - diário: um período = um dia; semanal: semana de segunda a domingo, cumprida ao atingir a meta.
 * - o período atual ainda aberto não quebra a sequência (só conta se já cumprido).
 */
export interface HabitRule {
  frequency: "daily" | "weekly";
  targetPerPeriod: number;
}

export interface HabitStats {
  current: number;
  best: number;
  doneToday: boolean;
  /** Registros no período atual e meta do período. */
  periodCount: number;
  periodTarget: number;
  /** % dos últimos 30 dias com registro (diário) — indicador de constância. */
  last30Rate: number;
}

const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay(); // 0 = domingo
const weekStart = (d: string) => addDaysToDateString(d, -((weekday(d) + 6) % 7));

export function habitStats(rule: HabitRule, logDates: string[], today: string): HabitStats {
  const days = new Set(logDates.filter((d) => d <= today));
  const target = Math.max(1, rule.targetPerPeriod);
  const periodOf = rule.frequency === "daily" ? (d: string) => d : weekStart;
  const step = rule.frequency === "daily" ? 1 : 7;
  const counts = new Map<string, number>();
  for (const d of days) counts.set(periodOf(d), (counts.get(periodOf(d)) ?? 0) + 1);
  const done = (p: string) => (counts.get(p) ?? 0) >= target;

  const currentPeriod = periodOf(today);
  let p = done(currentPeriod) ? currentPeriod : addDaysToDateString(currentPeriod, -step);
  let current = 0;
  while (done(p)) {
    current++;
    p = addDaysToDateString(p, -step);
  }

  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const period of [...counts.keys()].filter(done).sort()) {
    run = prev && addDaysToDateString(prev, step) === period ? run + 1 : 1;
    best = Math.max(best, run);
    prev = period;
  }

  let hits = 0;
  for (let i = 0; i < 30; i++) if (days.has(addDaysToDateString(today, -i))) hits++;

  return {
    current,
    best: Math.max(best, current),
    doneToday: days.has(today),
    periodCount: counts.get(currentPeriod) ?? 0,
    periodTarget: target,
    last30Rate: Math.round((hits / 30) * 100),
  };
}
