import { db } from "@/lib/db";
import type { JobHandler } from "./queue";
import { AsaasClient, asaasConfig } from "../payments/asaas";
import { executePaymentOperation } from "../services/payments";
import { z } from "zod";
export const PAYMENT_JOB_HANDLERS: Record<string, JobHandler> = {
  "payments.execute": async payload => {
    const { workspaceId, operationId } = z.object({ workspaceId: z.uuid(), operationId: z.uuid() }).parse(payload);
    const [op] = await db.asService(q => q.query<{ kind: string }>("select kind from payment_operations where workspace_id=$1 and id=$2", [workspaceId, operationId]));
    if (!op) return;
    const scope = op.kind === "charge" ? "payments" : "billing";
    const config = asaasConfig(scope);
    if (!config || (scope === "payments" && workspaceId !== process.env.ASAAS_PAYMENTS_WORKSPACE_ID)) throw new Error("Não configurado");
    const url = new URL("/app/assinatura", process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").href;
    await executePaymentOperation(db, workspaceId, operationId, new AsaasClient(config), url);
  },
};
