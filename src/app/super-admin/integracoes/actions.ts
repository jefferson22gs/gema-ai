"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { setFlag } from "@/server/admin/control";
import { setPlatformSetting } from "@/server/admin/settings";
import { SWITCHES } from "@/server/admin/switches";
import { requireAdminPermission } from "@/server/session";

const KEYS = Object.values(SWITCHES) as [string, ...string[]];

/** Liga/desliga uma integração inteira (sem apagar credenciais nem dados). Auditado; vale em até 30 s. */
export async function toggleIntegrationAction(form: FormData) {
  const s = await requireAdminPermission("settings.manage");
  const key = z.enum(KEYS).parse(form.get("key"));
  await setFlag(db, s.userId, key, form.get("enabled") === "true");
  refresh();
}

/** Configurações não secretas da plataforma (motor do WhatsApp, número público, e-mail principal). */
export async function platformSettingAction(form: FormData) {
  const s = await requireAdminPermission("settings.manage");
  await setPlatformSetting(db, s.userId, String(form.get("key") ?? ""), String(form.get("value") ?? ""));
  refresh();
}
