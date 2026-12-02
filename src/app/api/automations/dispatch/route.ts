import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runDueAutomations } from "@/server/automations/engine";
import { sendTransactionalEmail } from "@/server/email";
import { json } from "@/server/http";
import { dispatchOutbox } from "@/server/notifications/dispatcher";
import { sendWebPush } from "@/server/notifications/push";
import { documentStorage, primaryWhatsAppFresh } from "@/server/runtime";
import { drainStorageDeletions } from "@/server/services/storage-cleanup";
import { dispatchDueReminders } from "@/server/services/reminders";
import { JOB_HANDLERS } from "@/server/jobs/handlers";
import { enqueue, runJobs } from "@/server/jobs/queue";
import { DOCUMENT_EXPIRY_JOB } from "@/server/jobs/document-handlers";
import { purgeExpiredIdempotencyKeys } from "@/server/idempotency";
import { isEnabled } from "@/server/admin/control";
import { runAdminAutomations } from "@/server/admin/automations";
import { applyDuePriceVersions } from "@/server/admin/operations";
import { purgeByRetention } from "@/server/services/consent";
import { generateCollectionReminders } from "@/server/services/payments";

/**
 * Job agendado (Vercel Cron / Supabase pg_cron via pg_net). Autenticado por CRON_SECRET.
 * Ordem: lembretes vencidos -> automações vencidas -> fila de jobs -> entrega do outbox. Tudo idempotente.
 */
async function handle(req: Request) {
  const secret = env.cronSecret();
  if (!secret) return json({ error: "CRON_SECRET não configurado." }, 503);
  const provided = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!provided || !safeEqual(provided, secret)) return json({ error: "não autorizado" }, 401);

  const now = new Date();
  const reminders = await db.asService((q) => dispatchDueReminders(q, now));
  const automations = await runDueAutomations(db, now);
  // Preço agendado no Control Center entra em vigor na data (só para novas assinaturas).
  await applyDuePriceVersions(db, now);
  await runAdminAutomations(db, now).catch(() => {});
  // Varredura diária do Open Finance (job idempotente por dia).
  await db.asService((q) => enqueue(q, "open_finance.schedule", {}, { dedupeKey: `of:schedule:${now.toISOString().slice(0, 10)}` }));
  // Fotografia mensal do patrimônio (idempotente por mês).
  if (now.getUTCDate() === 1) await db.asService((q) => enqueue(q, "patrimony.snapshot", {}, { dedupeKey: `nw:${now.toISOString().slice(0, 7)}` }));
  // Vencimentos de documentos (DOC-02): varredura diária idempotente; aviso só ao dono, uma vez por janela.
  await db.asService((q) => enqueue(q, DOCUMENT_EXPIRY_JOB, {}, { dedupeKey: `doc-expiry:${now.toISOString().slice(0, 10)}` }));
  // Regras personalizadas (AUT-02/03): a cada 10 min no máximo; insights (INS-01): uma vez por dia.
  await db.asService((q) => enqueue(q, "automations.flows.run", {}, { dedupeKey: `flows:${now.toISOString().slice(0, 15)}` }));
  await db.asService((q) => enqueue(q, "insights.schedule", {}, { dedupeKey: `ins:schedule:${now.toISOString().slice(0, 10)}` }));
  const collectionWorkspace = process.env.ASAAS_PAYMENTS_WORKSPACE_ID;
  if (collectionWorkspace && /^[0-9a-f-]{36}$/i.test(collectionWorkspace)) {
    await db.asService(q => generateCollectionReminders(q, collectionWorkspace, now));
  }
  const jobs = await runJobs(db, JOB_HANDLERS, now);
  const outbox = await dispatchOutbox({ db, now, sendEmail: sendTransactionalEmail, whatsapp: await primaryWhatsAppFresh(), sendPush: sendWebPush() });
  const idempotencyPurged = await purgeExpiredIdempotencyKeys(db);
  // Retenção (LGPD): uma vez por dia (01h UTC) e só com a flag ligada (nasce desligada; ação irreversível).
  const retention = now.getUTCHours() === 1 && now.getUTCMinutes() < 10 && (await isEnabled(db, "lgpd.retention_purge", false)) ? await purgeByRetention(db, now) : null;
  // HML-02 #7: objetos de documentos já apagados no banco (expurgo, exclusão de conta/workspace) saem do bucket.
  const storage = documentStorage();
  const storageCleanup = storage ? await drainStorageDeletions(db, storage.remove) : null;
  return json({ ok: true, at: now.toISOString(), reminders, automations, jobs, outbox, idempotencyPurged, retention, storageCleanup });
}

export const GET = handle;
export const POST = handle;
