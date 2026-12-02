"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requeueDeadJob } from "@/server/admin/control";
import { requireAdminPermission } from "@/server/session";

/** Reprocessa um job do dead-letter (OPS-01). Só administrador da plataforma; auditado. */
export async function requeueJobAction(form: FormData) {
  const s = await requireAdminPermission("operations.manage");
  const id = z.string().uuid().parse(form.get("id"));
  await requeueDeadJob(db, s.userId, id);
  refresh();
}
