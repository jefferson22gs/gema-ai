import type { Database } from "@/lib/db/types";
import type { ActorContext } from "../context";
import type { ExecutionOutcome } from "./executor";

/**
 * AI-05: pedido composto (2+ ações) vira um plano com passos rastreáveis. Os passos rodam em ordem; um passo
 * com dependência só roda se ela terminou com sucesso — senão é marcado "skipped" (não executa no escuro).
 */
export interface PlannedCall {
  name: string;
  args: Record<string, unknown>;
  /** Índice do passo de que este depende (vindo do modelo como `_depends_on`, opcional). */
  dependsOn?: number;
}

export type StepStatus = "pending" | "running" | "succeeded" | "failed" | "awaiting_confirmation" | "skipped" | "cancelled";

/** Extrai a dependência declarada e normaliza: só pode apontar para um passo anterior. */
export function planCalls(calls: { name: string; args: Record<string, unknown> }[]): PlannedCall[] {
  return calls.map((c, i) => {
    const { _depends_on: dep, ...args } = c.args ?? {};
    const n = typeof dep === "number" && Number.isInteger(dep) && dep >= 0 && dep < i ? dep : undefined;
    return { name: c.name, args, dependsOn: n };
  });
}

/** Status final do plano a partir dos passos. */
export function planStatus(steps: StepStatus[]): "completed" | "partial" | "failed" | "awaiting_confirmation" | "cancelled" {
  if (steps.every((s) => s === "cancelled")) return "cancelled";
  if (steps.some((s) => s === "awaiting_confirmation")) return "awaiting_confirmation";
  if (steps.every((s) => s === "succeeded")) return "completed";
  if (steps.some((s) => s === "succeeded")) return "partial";
  return "failed";
}

export async function createPlan(db: Database, ctx: ActorContext, input: { conversationId: string; messageId: string; agent: string; request: string; traceId: string; steps: PlannedCall[] }) {
  return db.asService(async (q) => {
    const [plan] = await q.query<{ id: string }>(
      `insert into execution_plans (workspace_id, owner_id, conversation_id, message_id, agent, request_text, trace_id)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [ctx.workspaceId, ctx.userId, input.conversationId, input.messageId, input.agent, input.request.slice(0, 4000), input.traceId],
    );
    for (const [i, s] of input.steps.entries()) {
      await q.query(
        "insert into execution_plan_steps (plan_id, position, workspace_id, tool_name, depends_on) values ($1, $2, $3, $4, $5)",
        [plan.id, i, ctx.workspaceId, s.name, s.dependsOn ?? null],
      );
    }
    return plan.id;
  });
}

export async function recordStep(db: Database, planId: string, position: number, status: StepStatus, outcome?: ExecutionOutcome) {
  await db.asService((q) =>
    q.query(
      `update execution_plan_steps set status = $3, execution_id = coalesce($4, execution_id), message = $5,
         started_at = coalesce(started_at, now()), finished_at = case when $3 in ('running', 'pending') then null else now() end
       where plan_id = $1 and position = $2`,
      [planId, position, status, outcome?.executionId ?? null, outcome?.message?.slice(0, 500) ?? null],
    ),
  );
}

export async function finishPlan(db: Database, planId: string, steps: StepStatus[]) {
  const status = planStatus(steps);
  await db.asService((q) =>
    q.query("update execution_plans set status = $2, finished_at = case when $2 = 'awaiting_confirmation' then null else now() end where id = $1 and status <> 'cancelled'", [planId, status]),
  );
  return status;
}

export async function listPlans(db: Database, ctx: ActorContext, limit = 20) {
  return db.asUser(ctx.userId, async (q) => {
    const plans = await q.query<{ id: string; agent: string; request_text: string; status: string; trace_id: string; created_at: Date }>(
      "select id, agent, request_text, status, trace_id, created_at from execution_plans where workspace_id = $1 and owner_id = $2 order by created_at desc limit $3",
      [ctx.workspaceId, ctx.userId, limit],
    );
    if (!plans.length) return [];
    const steps = await q.query<{ plan_id: string; position: number; tool_name: string; status: StepStatus; depends_on: number | null; message: string | null }>(
      "select plan_id, position, tool_name, status, depends_on, message from execution_plan_steps where plan_id = any($1::uuid[]) order by plan_id, position",
      [plans.map((p) => p.id)],
    );
    return plans.map((p) => ({ ...p, steps: steps.filter((s) => s.plan_id === p.id) }));
  });
}

export async function cancelPlan(db: Database, ctx: ActorContext, planId: string): Promise<number> {
  const [r] = await db.asUser(ctx.userId, (q) => q.query<{ n: number }>("select public.cancel_execution_plan($1) as n", [planId]));
  return r.n;
}
