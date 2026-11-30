import { addDaysToDateString, localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import { habitStats, type HabitStats } from "../habits/streak";

export interface HabitView {
  id: string;
  name: string;
  frequency: "daily" | "weekly";
  target_per_period: number;
  visibility: "private" | "workspace";
  owner_id: string;
  stats: HabitStats;
  /** Últimos 14 dias (mais antigo primeiro) para o mapa de constância. */
  recent: { date: string; done: boolean }[];
}

export async function listHabits(deps: ServiceDeps): Promise<HabitView[]> {
  const { q, ctx } = deps;
  const today = localDateString(ctx.now, ctx.timezone);
  const habits = await q.query<{ id: string; name: string; frequency: "daily" | "weekly"; target_per_period: number; visibility: "private" | "workspace"; owner_id: string }>(
    "select id, name, frequency, target_per_period, visibility, owner_id from habits where workspace_id = $1 and archived_at is null order by created_at",
    [ctx.workspaceId],
  );
  if (!habits.length) return [];
  // Uma consulta para todos os registros (evita N+1); 400 dias bastam para melhor sequência anual.
  const logs = await q.query<{ habit_id: string; done_on: string }>(
    "select habit_id, to_char(done_on, 'YYYY-MM-DD') as done_on from habit_logs where habit_id = any($1::uuid[]) and done_on >= $2",
    [habits.map((h) => h.id), addDaysToDateString(today, -400)],
  );
  const byHabit = new Map<string, string[]>();
  for (const l of logs) byHabit.set(l.habit_id, [...(byHabit.get(l.habit_id) ?? []), l.done_on]);
  return habits.map((h) => {
    const dates = byHabit.get(h.id) ?? [];
    const set = new Set(dates);
    return {
      ...h,
      stats: habitStats({ frequency: h.frequency, targetPerPeriod: h.target_per_period }, dates, today),
      recent: Array.from({ length: 14 }, (_, i) => {
        const date = addDaysToDateString(today, i - 13);
        return { date, done: set.has(date) };
      }),
    };
  });
}

export async function createHabit(deps: ServiceDeps, input: { name: string; frequency?: "daily" | "weekly"; targetPerPeriod?: number; visibility?: "private" | "workspace" }) {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new DomainError("invalid", "Nome do hábito obrigatório (até 80 caracteres).");
  const frequency = input.frequency ?? "daily";
  const target = frequency === "daily" ? 1 : input.targetPerPeriod ?? 1;
  if (!Number.isInteger(target) || target < 1 || target > 7) throw new DomainError("invalid", "Meta semanal deve ser de 1 a 7 vezes.");
  const [row] = await deps.q.query<{ id: string }>(
    "insert into habits (workspace_id, owner_id, name, frequency, target_per_period, visibility) values ($1, $2, $3, $4, $5, $6) returning id",
    [deps.ctx.workspaceId, deps.ctx.userId, name, frequency, target, input.visibility ?? "private"],
  );
  return row.id;
}

/** Marca/desmarca o dia (padrão: hoje no fuso do usuário). Idempotente. */
export async function setHabitDone(deps: ServiceDeps, habitId: string, done: boolean, date?: string) {
  const { q, ctx } = deps;
  const today = localDateString(ctx.now, ctx.timezone);
  const day = date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) throw new DomainError("invalid", "Não é possível registrar um dia futuro.");
  if (day < addDaysToDateString(today, -60)) throw new DomainError("invalid", "Só é possível registrar os últimos 60 dias.");
  if (done) {
    try {
      await q.query(
        "insert into habit_logs (habit_id, workspace_id, owner_id, done_on) values ($1, $2, $3, $4) on conflict (habit_id, done_on) do nothing",
        [habitId, ctx.workspaceId, ctx.userId, day],
      );
    } catch (e) {
      if (e instanceof Error && /row-level security/.test(e.message)) throw new DomainError("forbidden", "Só quem criou o hábito pode registrá-lo.");
      throw e;
    }
  } else {
    await q.query("delete from habit_logs where habit_id = $1 and owner_id = $2 and done_on = $3", [habitId, ctx.userId, day]);
  }
}

export async function archiveHabit({ q, ctx }: ServiceDeps, id: string) {
  const rows = await q.query("update habits set archived_at = now() where id = $1 and owner_id = $2 and archived_at is null returning id", [id, ctx.userId]);
  return rows.length > 0;
}
