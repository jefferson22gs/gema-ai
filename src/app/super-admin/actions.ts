"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdminPermission } from "@/server/session";

/** Estado de tratamento de um alerta da central de atenção (o alerta em si continua derivado dos dados). */
export async function setAlertStateAction(form: FormData) {
  const s = await requireAdminPermission("operations.manage");
  const key = z.string().regex(/^[a-z0-9_.]{3,120}$/).parse(form.get("key"));
  const status = z.enum(["open", "acknowledged", "resolved", "ignored"]).parse(form.get("status"));
  await db.asService(async (q) => {
    await q.query(
      `insert into admin_alert_states (alert_key, status, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (alert_key) do update set status = excluded.status, updated_by = excluded.updated_by, updated_at = now()`,
      [key, status, s.userId],
    );
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.alert.state', 'alert', $2, $3)",
      [s.userId, key, JSON.stringify({ status })]);
  });
  refresh();
}
