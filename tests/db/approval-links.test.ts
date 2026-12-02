import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { confirmExecution, executeToolCalls } from "@/server/ai/executor";
import { APPROVAL_LINK_TTL_MS, createApprovalLink, decideApprovalLink, openApprovalLink } from "@/server/services/approval-links";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/**
 * V5 §2–3: operação sensível (risco 3) pedida pelo WhatsApp só executa com aprovação autenticada no app.
 * "sim" no canal não vale; o link é de uso único, expira, é do titular certo e não altera o que foi pedido.
 */
let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let bob: { id: string; personalWorkspaceId: string };
// Relativo ao relógio real: created_at usa now() do banco e a constraint exige expires_at > created_at.
const T0 = new Date(Date.now() + 60_000);
const wa = (u: typeof ana): ActorContext => ({ userId: u.id, workspaceId: u.personalWorkspaceId, timezone: "America/Sao_Paulo", now: T0, channel: "whatsapp" });
const app = (u: typeof ana): ActorContext => ({ ...wa(u), channel: "dashboard" });

/** Pede pelo WhatsApp uma ação de risco 3 (criar contato) e devolve o id da execução pendente. */
async function sensitiveFromWhatsApp(u: typeof ana, name: string) {
  const [o] = await executeToolCalls({ db, ctx: wa(u), google: null }, [{ name: "create_contact", args: { name, phone: "+5511955554444" } }], `k-${name}`);
  expect(o.status).toBe("awaiting_confirmation");
  expect((o.data as { requiresAppApproval?: boolean }).requiresAppApproval).toBe(true);
  return o.executionId!;
}
const contactExists = async (name: string) => (await pg.query("select 1 from contacts where name = $1", [name])).rows.length > 0;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@aprova.test");
  bob = await createUser(pg, "bob@aprova.test");
});

describe("aprovação segura de operação sensível vinda do WhatsApp", () => {
  it("'sim' no WhatsApp NÃO executa; o banco também recusa sem a aprovação do app", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato A");
    const r = await confirmExecution({ db, ctx: wa(ana), google: null }, id);
    expect(r.status).not.toBe("succeeded");
    expect(await contactExists("Contato A")).toBe(false);
    // Defesa em profundidade: mesmo um UPDATE direto do titular é barrado pelo trigger.
    await expect(db.asUser(ana.id, (q) => q.query("update ai_tool_executions set status = 'running' where id = $1", [id]))).rejects.toThrow(/aprovação autenticada/);
  });

  it("link aprovado no app pelo titular executa exatamente o que foi pedido, uma vez", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato B");
    const { token } = await createApprovalLink(db, wa(ana), id, T0);
    const view = await openApprovalLink(db, wa(ana), token, T0);
    expect(view).toMatchObject({ executionId: id, tool: "create_contact", status: "pending", risk: 3 });
    expect(await contactExists("Contato B")).toBe(false); // abrir o link não executa nada

    const r = await decideApprovalLink({ db, ctx: app(ana), google: null }, token, "approve", T0);
    expect(r.status).toBe("succeeded");
    expect(await contactExists("Contato B")).toBe(true);
    // Reutilizar o link (duplo clique, replay) não executa de novo.
    await expect(decideApprovalLink({ db, ctx: app(ana), google: null }, token, "approve", T0)).rejects.toThrow(/já foi utilizada/);
    expect((await pg.query("select 1 from contacts where name = 'Contato B'")).rows).toHaveLength(1);
    // Auditoria da decisão.
    const [row] = (await pg.query<{ decision: string; status: string }>("select decision, status from ai_tool_executions where id = $1", [id])).rows;
    expect(row).toEqual({ decision: "approved", status: "succeeded" });
  });

  it("link aberto por OUTRO usuário logado: não revela nem executa", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato C");
    const { token } = await createApprovalLink(db, wa(ana), id, T0);
    await expect(openApprovalLink(db, wa(bob), token, T0)).rejects.toThrow(/outra conta/);
    await expect(decideApprovalLink({ db, ctx: app(bob), google: null }, token, "approve", T0)).rejects.toThrow(/outra conta/);
    expect(await contactExists("Contato C")).toBe(false);
    // O link continua válido para a dona (a tentativa alheia não o consumiu).
    expect((await openApprovalLink(db, wa(ana), token, T0)).status).toBe("pending");
  });

  it("link expirado não aprova", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato D");
    const { token } = await createApprovalLink(db, wa(ana), id, T0);
    const later = new Date(T0.getTime() + APPROVAL_LINK_TTL_MS + 1000);
    expect((await openApprovalLink(db, wa(ana), token, later)).status).toBe("expired");
    await expect(decideApprovalLink({ db, ctx: app(ana), google: null }, token, "approve", later)).rejects.toThrow(/expirou/);
    expect(await contactExists("Contato D")).toBe(false);
  });

  it("rejeição pelo app encerra a operação e o link", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato E");
    const { token } = await createApprovalLink(db, wa(ana), id, T0);
    expect(await decideApprovalLink({ db, ctx: app(ana), google: null }, token, "reject", T0)).toEqual({ status: "rejected", executionId: id });
    expect(await contactExists("Contato E")).toBe(false);
    await expect(decideApprovalLink({ db, ctx: app(ana), google: null }, token, "approve", T0)).rejects.toThrow(/já foi utilizada/);
  });

  it("token adulterado e token inexistente: not_found sem efeito", async () => {
    await expect(openApprovalLink(db, wa(ana), "x' or 1=1 --", T0)).rejects.toThrow(/inválido/);
    await expect(openApprovalLink(db, wa(ana), "A".repeat(32), T0)).rejects.toThrow(/inválido/);
  });

  it("conteúdo aprovado não pode ser trocado depois do pedido", async () => {
    const id = await sensitiveFromWhatsApp(ana, "Contato F");
    await expect(db.asUser(ana.id, (q) => q.query("update ai_tool_executions set arguments = '{\"name\":\"Trocado\"}' where id = $1", [id]))).rejects.toThrow(/não podem ser alterados/);
    await expect(db.asUser(ana.id, (q) => q.query("update ai_tool_executions set requires_app_approval = false where id = $1", [id]))).rejects.toThrow(/não pode ser desligado/);
  });

  it("no painel (já autenticado) a mesma operação segue a confirmação normal", async () => {
    const [o] = await executeToolCalls({ db, ctx: app(ana), google: null }, [{ name: "create_contact", args: { name: "Contato G" } }], "k-painel");
    expect(o.status).toBe("awaiting_confirmation");
    expect((o.data as { requiresAppApproval?: boolean } | undefined)?.requiresAppApproval).toBeUndefined();
    expect((await confirmExecution({ db, ctx: app(ana), google: null }, o.executionId!)).status).toBe("succeeded");
  });

  it("usuário comum não cria nem lê link de outra pessoa direto no banco", async () => {
    await expect(db.asUser(bob.id, (q) => q.query("insert into approval_links (execution_id, workspace_id, user_id, token_hash, expires_at) values (gen_random_uuid(), $1, $2, 'x', now() + interval '1 hour')", [bob.personalWorkspaceId, bob.id]))).rejects.toThrow(/permission denied/);
    expect((await db.asUser(bob.id, (q) => q.query("select 1 from approval_links where user_id = $1", [ana.id])))).toHaveLength(0);
  });
});
