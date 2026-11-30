import { z } from "zod";
import { db } from "@/lib/db";
import { json, readRawBody, webhookAllowed, webhookFailed } from "../http";
import { asaasConfig, verifyAsaasWebhook } from "./asaas";
import { applyAsaasEvent } from "../services/payments";

/** Configure URL com ?workspaceId=<uuid>. O vínculo persistido também precisa pertencer ao workspace. */
export async function handleAsaasWebhook(req: Request, scope: "billing" | "payments") {
  const config = asaasConfig(scope);
  if (!config) return json({ error: "Não configurado" }, 503);
  if (!(await webhookAllowed(req, `asaas-${scope}`))) return json({ error: "rate limited" }, 429);
  const raw = await readRawBody(req, 200_000);
  if (raw === null) return json({ error: "payload muito grande" }, 413);
  const check = verifyAsaasWebhook(raw, req.headers, config.webhookToken);
  if (!check.ok) {
    await webhookFailed(req, `asaas-${scope}`);
    return json({ error: "Token ou evento inválido" }, 401);
  }
  // A referência é só uma dica de roteamento autenticada; applyAsaasEvent exige o ID remoto persistido.
  const reference = check.event.payment?.externalReference ?? check.event.subscription?.externalReference;
  const workspaceId = z.uuid().safeParse(new URL(req.url).searchParams.get("workspaceId") ?? reference?.split(":")[0]);
  if (!workspaceId.success) return json({ error: "Workspace obrigatório" }, 400);
  if (scope === "payments" && workspaceId.data !== process.env.ASAAS_PAYMENTS_WORKSPACE_ID) return json({ error: "Workspace inválido" }, 403);
  try { return json({ status: await applyAsaasEvent(db, workspaceId.data, scope, check.event) }); }
  catch { return json({ error: "Evento não aplicado. Reentregue após conciliação." }, 500); }
}
