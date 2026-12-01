import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { executeToolCalls, confirmExecution } from "@/server/ai/executor";
import { createApprovalLink, openApprovalLink, decideApprovalLink } from "@/server/services/approval-links";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let user: { id: string; personalWorkspaceId: string };
const context = (channel: ActorContext["channel"]): ActorContext => ({
  userId: user.id, workspaceId: user.personalWorkspaceId,
  timezone: "America/Sao_Paulo", now: new Date(), channel,
});
async function pending(label: string) {
  const ctx = context("whatsapp");
  const [out] = await executeToolCalls({ db, ctx, google: null }, [{ name: "create_contact", args: { name: label } }], label);
  expect(out.status).toBe("awaiting_confirmation");
  const link = await createApprovalLink(db, ctx, out.executionId!);
  return { ...link, id: out.executionId! };
}
beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  user = await createUser(pg, "approval-boundaries@example.test");
});

describe("revisão local V5 — limites de aprovação", () => {
  it("exigência do app já nasce no INSERT, sem janela entre duas transações", async () => {
    const guarded: Database = {
      ...db,
      asUser: (id, fn) => db.asUser(id, async (q) => {
        const result = await fn(q);
        const vulnerable = await q.query("select id from ai_tool_executions where actor_id = $1 and idempotency_key like 'fronteira-atomica%' and risk_level >= 3 and status = 'awaiting_confirmation' and not requires_app_approval", [id]);
        if (vulnerable.length) throw new Error("pendência sensível sem proteção no commit");
        return result;
      }),
    };
    const [result] = await executeToolCalls({ db: guarded, ctx: context("whatsapp"), google: null }, [{ name: "create_contact", args: { name: "fronteira-atomica" } }], "fronteira-atomica");
    expect(result.status).toBe("awaiting_confirmation");
  });

  it("viaApp não transforma contexto WhatsApp em sessão do painel", async () => {
    const { id } = await pending("fronteira-canal");
    const result = await confirmExecution({ db, ctx: context("whatsapp"), google: null }, id, { viaApp: true });
    expect(result.status).not.toBe("succeeded");
    expect((await pg.query("select 1 from contacts where name = 'fronteira-canal'")).rows).toHaveLength(0);
    expect((await pg.query<{ status: string }>("select status from ai_tool_executions where id = $1", [id])).rows[0].status).toBe("awaiting_confirmation");
  });

  it("workspace ativo diferente não revela detalhes nem consome o link", async () => {
    const { token, id } = await pending("fronteira-workspace");
    const another = await createUser(pg, "approval-other@example.test");
    const wrong = { ...context("dashboard"), workspaceId: another.personalWorkspaceId };
    await expect(openApprovalLink(db, wrong, token)).rejects.toThrow();
    await expect(decideApprovalLink({ db, ctx: wrong, google: null }, token, "approve")).rejects.toThrow();
    expect((await pg.query("select 1 from approval_links where execution_id = $1 and used_at is not null", [id])).rows).toHaveLength(0);
    expect((await openApprovalLink(db, context("dashboard"), token)).status).toBe("pending");
  });

  it("link não pode ser decidido pelo contexto do WhatsApp", async () => {
    const { token, id } = await pending("fronteira-link-canal");
    await expect(decideApprovalLink({ db, ctx: context("whatsapp"), google: null }, token, "approve")).rejects.toThrow(/aplicativo autenticado/);
    expect((await pg.query("select 1 from approval_links where execution_id = $1 and used_at is not null", [id])).rows).toHaveLength(0);
  });

  it("dois cliques simultâneos consomem o token uma única vez", async () => {
    const { token } = await pending("fronteira-concorrencia");
    const results = await Promise.allSettled([1, 2].map(() => decideApprovalLink({ db, ctx: context("dashboard"), google: null }, token, "approve")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const succeeded = results.find((r) => r.status === "fulfilled");
    if (succeeded?.status === "fulfilled") expect(succeeded.value.status).toBe("succeeded");
    expect((await pg.query("select 1 from contacts where name = 'fronteira-concorrencia'")).rows).toHaveLength(1);
  });

  it("resultado aprovado gera aviso único e genérico, na mesma transação", async () => {
    const { token, id } = await pending("notificacao-nao-expor-nome");
    const result = await decideApprovalLink({ db, ctx: context("dashboard"), google: null }, token, "approve");
    expect(result.status).toBe("succeeded");
    const rows = (await pg.query<{ body: string; channels: string[]; user_id: string; workspace_id: string }>(
      "select body, channels, user_id, workspace_id from notification_outbox where dedupe_key = $1", [`approval-result:${id}`],
    )).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: user.id, workspace_id: user.personalWorkspaceId, channels: ["dashboard", "whatsapp"] });
    expect(rows[0].body).not.toContain("notificacao-nao-expor-nome");
    await expect(decideApprovalLink({ db, ctx: context("dashboard"), google: null }, token, "approve")).rejects.toThrow();
    expect((await pg.query("select id from notification_outbox where dedupe_key = $1", [`approval-result:${id}`])).rows).toHaveLength(1);
  });

  it("rejeição pelo app também notifica sem executar a ação", async () => {
    const { token, id } = await pending("notificacao-rejeitada");
    await decideApprovalLink({ db, ctx: context("dashboard"), google: null }, token, "reject");
    const rows = (await pg.query<{ body: string }>("select body from notification_outbox where dedupe_key = $1", [`approval-result:${id}`])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain("rejeitada");
    expect((await pg.query("select id from contacts where name = 'notificacao-rejeitada'")).rows).toHaveLength(0);
  });

  it("membro revogado não consegue mais abrir o resumo da operação", async () => {
    const { token, id } = await pending("fronteira-vinculo");
    await pg.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [user.personalWorkspaceId, user.id]);
    try {
      await expect(openApprovalLink(db, context("dashboard"), token)).rejects.toThrow();
      await expect(decideApprovalLink({ db, ctx: context("dashboard"), google: null }, token, "approve")).rejects.toThrow();
      expect((await pg.query("select 1 from approval_links where execution_id = $1 and used_at is not null", [id])).rows).toHaveLength(0);
    } finally {
      await pg.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [user.personalWorkspaceId, user.id]);
    }
  });
});
