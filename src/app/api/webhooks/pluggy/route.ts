import { db } from "@/lib/db";
import { enqueue } from "@/server/jobs/queue";
import { json, readRawBody, webhookAllowed, webhookFailed } from "@/server/http";
import { bankProvider } from "@/server/runtime";
import { logWebhook, logWebhookInTransaction } from "@/server/webhooks/log";
import { isEnabled } from "@/server/admin/control";

/**
 * Webhook Pluggy: assinatura `X-Pluggy-Signature` (HMAC do corpo cru, janela 5 min), dedupe por eventId.
 * Não confiamos no payload: só enfileiramos uma sincronização da conexão, que relê o item na API.
 * Responde rápido (a Pluggy exige 2xx em até 10 s). Assinatura inválida => 401 (não é retentada).
 */
const SYNC_EVENTS = new Set(["item/updated", "item/error", "item/login_succeeded", "transactions/created", "transactions/updated", "transactions/deleted"]);

export async function POST(req: Request) {
  const provider = bankProvider();
  if (!provider) return json({ error: "Open Finance não configurado." }, 503);
  if (!(await isEnabled(db, "integration.pluggy"))) return json({ error: "Open Finance desativado pela administração." }, 503);
  if (!(await webhookAllowed(req, "pluggy"))) return json({ error: "rate limited" }, 429);
  const raw = await readRawBody(req, 200_000);
  if (raw === null) return json({ error: "payload muito grande" }, 413);
  const verified = provider.verifyWebhook(raw, req.headers);
  if (!verified.ok) {
    await webhookFailed(req, "pluggy");
    await logWebhook(db, { provider: "pluggy", providerEventId: null, signatureValid: false, status: "rejected", reason: verified.reason });
    return json({ error: "assinatura inválida" }, 401);
  }
  const ev = verified.event;
  const result = await db.asService(async (q) => {
    const log = await logWebhookInTransaction(q, { provider: "pluggy", providerEventId: ev.eventId, signatureValid: true, status: "received", payload: { event: ev.event, itemId: ev.itemId } });
    if (log.duplicate) return "duplicate";
    const [conn] = ev.itemId ? await q.query<{ id: string; workspace_id: string }>(
      "select id, workspace_id from bank_connections where provider = 'pluggy' and external_item_id = $1 and revoked_at is null", [ev.itemId],
    ) : [];
    let status = "ignored";
    if (conn && ev.event === "item/deleted") {
      await q.query("update bank_connections set status = 'revoked', revoked_at = coalesce(revoked_at, now()) where id = $1 and workspace_id = $2", [conn.id, conn.workspace_id]);
      status = "processed";
    } else if (conn && SYNC_EVENTS.has(ev.event)) {
      const bucket = Math.floor(Date.now() / 120_000);
      await enqueue(q, "open_finance.sync", { connectionId: conn.id, trigger: "webhook" }, { dedupeKey: `of:wh:${conn.id}:${bucket}` });
      status = "queued";
    }
    await q.query("update provider_webhook_events set status = $2, processed_at = now() where id = $1", [log.id, status === "ignored" ? "ignored" : "processed"]);
    return status;
  });
  return json({ status: result });
}
