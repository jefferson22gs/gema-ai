import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { json, readRawBody, webhookAllowed, webhookFailed } from "@/server/http";
import { logWebhook, logWebhookInTransaction } from "@/server/webhooks/log";
import { verifySvixSignature } from "@/server/webhooks/verify";

const STATUS: Record<string, "delivered" | "bounced" | "failed"> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "failed",
  "email.failed": "failed",
};

export async function POST(req: Request) {
  const secret = env.resendWebhookSecret();
  if (!secret) return json({ error: "Webhook Resend não configurado." }, 503);
  if (!(await webhookAllowed(req, "resend"))) return json({ error: "rate limited" }, 429);
  const raw = await readRawBody(req);
  if (raw === null) return json({ error: "payload muito grande" }, 413);
  const eventId = req.headers.get("svix-id");
  const check = verifySvixSignature(raw, { id: eventId, timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") }, secret);
  if (!check.ok) {
    await webhookFailed(req, "resend");
    await logWebhook(db, { provider: "resend", providerEventId: null, signatureValid: false, status: "rejected", reason: check.reason });
    return json({ error: "assinatura inválida" }, 401);
  }
  const event = JSON.parse(raw) as { type?: string; data?: { email_id?: string } };
  const result = await db.asService(async (q) => {
    const log = await logWebhookInTransaction(q, { provider: "resend", providerEventId: eventId, signatureValid: true, status: "received", payload: { type: event.type } });
    if (log.duplicate) return "duplicate";
    const status = event.type ? STATUS[event.type] : undefined;
    const applies = status && event.data?.email_id;
    if (applies) {
      await q.query("update email_messages set status = $3 where provider = $1 and provider_message_id = $2 and status <> 'delivered'", ["resend", event.data!.email_id, status]);
    }
    await q.query("update provider_webhook_events set status = $2, processed_at = now() where id = $1", [log.id, applies ? "processed" : "ignored"]);
    return "ok";
  });
  return json({ status: result });
}
