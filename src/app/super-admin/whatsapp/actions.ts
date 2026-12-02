"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { adminRevokeChannel, assertSuperAdmin } from "@/server/admin/whatsapp-central";
import { whaileysProvider } from "@/server/runtime";
import { requireAdminPermission } from "@/server/session";

/** Abre a sessão do NÚMERO CENTRAL (QR para o admin). Auditado; o QR em si nunca é salvo. */
export async function connectCentralAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  await assertSuperAdmin(db, s.userId);
  const wh = whaileysProvider();
  if (!wh) return;
  const phone = z.string().regex(/^\d{10,15}$/).optional().catch(undefined).parse((form.get("phone") as string | null)?.replace(/\D/g, "") || undefined);
  await wh.connect(phone);
  await db.asService((q) => q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'whatsapp.central.connect', 'whatsapp', 'central')", [s.userId]));
  refresh();
}

/** Desconecta o número central. Exige digitar DESCONECTAR (ação destrutiva para todos os clientes). */
export async function disconnectCentralAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  if (form.get("confirm") !== "DESCONECTAR") return;
  await assertSuperAdmin(db, s.userId);
  const wh = whaileysProvider();
  if (!wh) return;
  await wh.disconnect();
  await db.asService((q) => q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'whatsapp.central.disconnect', 'whatsapp', 'central')", [s.userId]));
  refresh();
}

export async function revokeChannelAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  const id = z.string().uuid().parse(form.get("id"));
  await adminRevokeChannel(db, s.userId, id, String(form.get("reason") ?? ""));
  refresh();
}
