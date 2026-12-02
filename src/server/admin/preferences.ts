import type { Database } from "@/lib/db/types";
import { TOURS } from "@/lib/admin/tours";
import { DomainError } from "@/server/context";

export interface AdminPrefs {
  welcomeSeenAt: Date | null;
  tours: Record<string, { status: "in_progress" | "paused" | "completed"; step: number; at: string }>;
  academy: Record<string, { done: boolean; at: string }>;
}

export async function getAdminPrefs(db: Database, userId: string): Promise<AdminPrefs> {
  const [r] = await db.asService((q) => q.query<{ welcome_seen_at: Date | null; tour_progress: AdminPrefs["tours"]; academy_progress: AdminPrefs["academy"] }>(
    "select welcome_seen_at, tour_progress, academy_progress from admin_preferences where user_id = $1", [userId],
  ));
  return { welcomeSeenAt: r?.welcome_seen_at ?? null, tours: r?.tour_progress ?? {}, academy: r?.academy_progress ?? {} };
}

export async function markWelcomeSeen(db: Database, userId: string): Promise<void> {
  await db.asService((q) => q.query(
    "insert into admin_preferences (user_id, welcome_seen_at) values ($1, now()) on conflict (user_id) do update set welcome_seen_at = coalesce(admin_preferences.welcome_seen_at, now()), updated_at = now()",
    [userId],
  ));
}

/** Grava progresso de um tour conhecido (id validado contra o catálogo; passo limitado ao tamanho do tour). */
export async function saveTourProgress(db: Database, userId: string, tourId: string, status: "in_progress" | "paused" | "completed", step: number): Promise<void> {
  const def = TOURS[tourId];
  if (!def) throw new DomainError("invalid", "Tour desconhecido.");
  if (!["in_progress", "paused", "completed"].includes(status)) throw new DomainError("invalid", "Status inválido.");
  const s = Math.max(0, Math.min(Math.trunc(step), def.steps.length));
  await db.asService((q) => q.query(
    `insert into admin_preferences (user_id, tour_progress) values ($1, jsonb_build_object($2::text, jsonb_build_object('status', $3::text, 'step', $4::int, 'at', now())))
     on conflict (user_id) do update set tour_progress = admin_preferences.tour_progress || excluded.tour_progress, updated_at = now()`,
    [userId, tourId, status, s],
  ));
}

export const ACADEMY_LESSONS = ["zero.navegar", "zero.indicadores", "zero.clientes", "zero.assinaturas", "zero.integracoes", "zero.seguranca", "vender.checklist"] as const;

export async function setLessonDone(db: Database, userId: string, lesson: string, done: boolean): Promise<void> {
  if (!(ACADEMY_LESSONS as readonly string[]).includes(lesson)) throw new DomainError("invalid", "Lição desconhecida.");
  await db.asService((q) => q.query(
    `insert into admin_preferences (user_id, academy_progress) values ($1, jsonb_build_object($2::text, jsonb_build_object('done', $3::boolean, 'at', now())))
     on conflict (user_id) do update set academy_progress = admin_preferences.academy_progress || excluded.academy_progress, updated_at = now()`,
    [userId, lesson, done],
  ));
}
