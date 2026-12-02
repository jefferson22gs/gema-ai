"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { markWelcomeSeen, saveTourProgress, setLessonDone } from "@/server/admin/preferences";
import { requireAdminPermission } from "@/server/session";

/** Progresso de treinamento: só grava preferências do próprio administrador, nunca executa operação. */
export async function saveTourProgressAction(tourId: string, status: "in_progress" | "paused" | "completed", step: number) {
  const s = await requireAdminPermission("training.read");
  const parsed = z.object({ tourId: z.string().max(80), status: z.enum(["in_progress", "paused", "completed"]), step: z.number().int().min(0).max(100) })
    .parse({ tourId, status, step });
  await saveTourProgress(db, s.userId, parsed.tourId, parsed.status, parsed.step);
}

export async function welcomeSeenAction() {
  const s = await requireAdminPermission("training.read");
  await markWelcomeSeen(db, s.userId);
}

export async function lessonAction(form: FormData) {
  const s = await requireAdminPermission("training.read");
  await setLessonDone(db, s.userId, z.string().max(40).parse(form.get("lesson")), form.get("done") === "1");
  refresh();
}
