import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { errorResponse, json, rateLimit, sameOrigin } from "@/server/http";
import { listDevices, removeSubscription, saveSubscription } from "@/server/notifications/push-subscriptions";
import { recordConsentChange } from "@/server/services/consent";
import { getSession } from "@/server/session";
import { isEnabled } from "@/server/admin/control";

/** POST: grava a inscrição Web Push deste navegador. DELETE: remove. Só mesma origem e usuário autenticado. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origem inválida." }, 403);
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!env.vapidPublicKey() || !env.vapidPrivateKey()) return json({ error: "Notificações push não configuradas nesta instalação." }, 503);
  if (!(await isEnabled(db, "feature.push"))) return json({ error: "Notificações push desativadas pela administração." }, 503);
  if (!(await rateLimit(`push:sub:${s.userId}`, 20, 3600))) return json({ error: "Muitas tentativas." }, 429);
  try {
    await saveSubscription(db, s.userId, await req.json().catch(() => null), req.headers.get("user-agent"));
    await db.asUser(s.userId, (q) => recordConsentChange(q, s.userId, "push", true));
    return json({ ok: true }, 201);
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origem inválida." }, 403);
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof body?.endpoint !== "string") return json({ error: "Requisição inválida." }, 400);
  const removed = await removeSubscription(db, s.userId, body.endpoint);
  // Revogação registrada quando não sobra nenhum aparelho inscrito.
  if (!(await listDevices(db, s.userId)).length) await db.asUser(s.userId, (q) => recordConsentChange(q, s.userId, "push", false));
  return json({ removed });
}
