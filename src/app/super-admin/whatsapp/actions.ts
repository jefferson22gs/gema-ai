"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { setFlag } from "@/server/admin/control";
import { setPlatformSetting } from "@/server/admin/settings";
import { adminRevokeChannel, assertSuperAdmin } from "@/server/admin/whatsapp-central";
import { evolutionProvider, whaileysProvider } from "@/server/runtime";
import { requireAdminPermission } from "@/server/session";

/**
 * Ações do número central. Conectar/reiniciar/desconectar exigem Owner (super_admin) e ficam na auditoria.
 * O QR é gerado sob demanda e só exibido na tela; nunca é salvo nem registrado.
 */
const ENGINE = z.enum(["evolution", "baileys_whaileys"]);
const phoneOf = (form: FormData) =>
  z.string().regex(/^\d{10,15}$/).optional().catch(undefined).parse((form.get("phone") as string | null)?.replace(/\D/g, "") || undefined);

async function audit(adminId: string, action: string, engine: string) {
  await db.asService((q) => q.query(
    "insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', $2, 'whatsapp', $3)",
    [adminId, action, engine],
  ));
}

/** Abre a sessão do motor escolhido (gera QR; com telefone, código de 8 dígitos). */
export async function connectCentralAction(_: { qr: string | null; code: string | null; message: string }, form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  await assertSuperAdmin(db, s.userId);
  const engine = ENGINE.parse(form.get("engine"));
  const phone = phoneOf(form);
  await audit(s.userId, "whatsapp.central.pairing_requested", engine);
  try {
    let result;
    if (engine === "evolution") result = await evolutionProvider()?.connect(phone);
    else {
      const wh = whaileysProvider();
      if (wh) { await wh.connect(phone); result = await wh.session(); }
    }
    const qr = result?.qr && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(result.qr) ? result.qr : null;
    const code = result?.pairingCode && /^[A-Za-z0-9-]{8,12}$/.test(result.pairingCode) ? result.pairingCode : null;
    return { qr, code, message: qr || code ? 'Use no WhatsApp do chip central.' : 'O motor ainda não devolveu um QR ou código. Confira a sessão e tente novamente.' };
  } catch { return { qr: null, code: null, message: 'Não foi possível solicitar o pareamento ao motor.' }; }
}

/** Reinicia só a sessão desta instância (as demais instâncias do servidor não são afetadas). */
export async function restartCentralAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  await assertSuperAdmin(db, s.userId);
  const engine = ENGINE.parse(form.get("engine"));
  if (engine === "evolution") await evolutionProvider()?.restart();
  else await whaileysProvider()?.connect();
  await audit(s.userId, "whatsapp.central.restart", engine);
  refresh();
}

/** Desconecta o número central. Exige digitar DESCONECTAR (ação destrutiva para todos os clientes). */
export async function disconnectCentralAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  if (form.get("confirm") !== "DESCONECTAR") return;
  await assertSuperAdmin(db, s.userId);
  const engine = ENGINE.catch("baileys_whaileys").parse(form.get("engine"));
  if (engine === "evolution") await evolutionProvider()?.disconnect();
  else await whaileysProvider()?.disconnect();
  await audit(s.userId, "whatsapp.central.disconnect", engine);
  refresh();
}

/** Escolhe o motor que atende o número central (sem deploy). Vale em até 30 s. */
export async function selectEngineAction(form: FormData) {
  const s = await requireAdminPermission("settings.manage");
  await assertSuperAdmin(db, s.userId);
  await setPlatformSetting(db, s.userId, "whatsapp.primary_provider", String(form.get("engine") ?? ""));
  refresh();
}

/** Liga/desliga um motor (recepção de mensagens) sem apagar credenciais. */
export async function toggleEngineAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  await assertSuperAdmin(db, s.userId);
  const engine = z.enum(["evolution", "baileys_whaileys", "meta_cloud"]).parse(form.get("engine"));
  await setFlag(db, s.userId, `integration.${engine}`, form.get("enabled") === "true");
  refresh();
}

export async function revokeChannelAction(form: FormData) {
  const s = await requireAdminPermission("integrations.manage");
  const id = z.string().uuid().parse(form.get("id"));
  await adminRevokeChannel(db, s.userId, id, String(form.get("reason") ?? ""));
  refresh();
}
