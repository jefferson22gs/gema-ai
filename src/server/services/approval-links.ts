import { randomBytes } from "node:crypto";
import type { Database } from "@/lib/db/types";
import { sha256Hex } from "@/lib/crypto";
import { DomainError, type ActorContext } from "../context";
import { confirmExecution, rejectExecution, type ExecutionOutcome } from "../ai/executor";
import type { GoogleGateway } from "../integrations/google/types";

/**
 * Aprovação segura em 1 clique (V5 §3). O link enviado pelo WhatsApp só LOCALIZA a operação: aprovar exige sessão
 * autenticada do MESMO titular, no MESMO workspace, antes de expirar, uma única vez. O conteúdo aprovado é o que foi
 * pedido (argumentos imutáveis + hash conferido em confirmExecution).
 */
export const APPROVAL_LINK_TTL_MS = 15 * 60_000;

export async function createApprovalLink(db: Database, ctx: Pick<ActorContext, "userId" | "workspaceId">, executionId: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now.getTime() + APPROVAL_LINK_TTL_MS);
  const created = await db.asService((q) =>
    q.query(
      `insert into approval_links (execution_id, workspace_id, user_id, token_hash, expires_at)
       select e.id, e.workspace_id, e.actor_id, $4, $5 from ai_tool_executions e
       where e.id = $1 and e.actor_id = $2 and e.workspace_id = $3 and e.status = 'awaiting_confirmation' and e.requires_app_approval
       returning id`,
      [executionId, ctx.userId, ctx.workspaceId, sha256Hex(token), expiresAt],
    ),
  );
  if (!created.length) throw new DomainError("not_found", "Operação não encontrada ou não exige aprovação no app.");
  return { token, expiresAt };
}

export interface ApprovalView {
  linkId: string;
  executionId: string;
  tool: string;
  summary: string;
  risk: number;
  createdAt: Date;
  expiresAt: Date;
  status: "pending" | "used" | "expired" | "decided";
}

/** Resolve o token SÓ para o titular logado. Nunca executa nada. Outro usuário ⇒ not_found (sem revelar existência). */
export async function openApprovalLink(db: Database, ctx: Pick<ActorContext, "userId" | "workspaceId">, token: string, now = new Date()): Promise<ApprovalView> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new DomainError("not_found", "Link inválido.");
  const [row] = await db.asUser(ctx.userId, (q) =>
    q.query<{ id: string; execution_id: string; user_id: string; workspace_id: string; expires_at: Date; used_at: Date | null; tool_name: string; approval_summary: string | null; risk_level: number; created_at: Date; status: string }>(
      `select l.id, l.execution_id, l.user_id, l.workspace_id, l.expires_at, l.used_at, e.tool_name, e.approval_summary, e.risk_level, e.created_at, e.status
       from approval_links l join ai_tool_executions e on e.id = l.execution_id
       where l.token_hash = $1 and l.user_id = $2 and l.workspace_id = $3
         and e.actor_id = l.user_id and e.workspace_id = l.workspace_id`,
      [sha256Hex(token), ctx.userId, ctx.workspaceId],
    ),
  );
  if (!row || row.user_id !== ctx.userId) throw new DomainError("not_found", "Link inválido ou de outra conta.");
  if (!row.used_at) await db.asService((q) => q.query("update approval_links set opened_at = coalesce(opened_at, now()) where id = $1", [row.id]));
  const status: ApprovalView["status"] = row.used_at ? "used" : new Date(row.expires_at) <= now ? "expired" : row.status !== "awaiting_confirmation" ? "decided" : "pending";
  return {
    linkId: row.id, executionId: row.execution_id, tool: row.tool_name, summary: row.approval_summary ?? row.tool_name, risk: row.risk_level,
    createdAt: new Date(row.created_at), expiresAt: new Date(row.expires_at), status,
  };
}

/**
 * Decide pela tela autenticada. Consome o link ANTES de executar (uso único, à prova de duplo clique/replay) e só
 * então chama confirmExecution(viaApp), que revalida titular, workspace, expiração e hash dos argumentos.
 */
export async function decideApprovalLink(
  deps: { db: Database; ctx: ActorContext; google: GoogleGateway | null },
  token: string,
  decision: "approve" | "reject",
  now = new Date(),
): Promise<ExecutionOutcome | { status: "rejected"; executionId: string }> {
  if (deps.ctx.channel !== "dashboard") throw new DomainError("forbidden", "Aprove esta operação no aplicativo autenticado.");
  const view = await openApprovalLink(deps.db, deps.ctx, token, now);
  if (view.status !== "pending") throw new DomainError("invalid", view.status === "expired" ? "Este link expirou. Peça a operação de novo." : "Esta aprovação já foi utilizada.");
  const consumed = await deps.db.asService((q) =>
    q.query(
      `update approval_links l set used_at = $3
       where l.id = $1 and l.user_id = $2 and l.workspace_id = $4 and l.used_at is null and l.expires_at > $3
         and exists (select 1 from workspace_members m where m.workspace_id = l.workspace_id and m.user_id = l.user_id)
       returning id`,
      [view.linkId, deps.ctx.userId, now, deps.ctx.workspaceId],
    ),
  );
  if (!consumed.length) throw new DomainError("invalid", "Esta aprovação já foi utilizada.");
  // Nunca troca silenciosamente o workspace ativo; leitura e decisão foram validadas nesse mesmo contexto.
  const ctx = deps.ctx;
  if (decision === "reject") {
    await rejectExecution({ db: deps.db, ctx, google: deps.google }, view.executionId);
    return { status: "rejected", executionId: view.executionId };
  }
  return confirmExecution({ db: deps.db, ctx, google: deps.google }, view.executionId, { viaApp: true });
}
