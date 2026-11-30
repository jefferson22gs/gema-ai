import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { createTasksFromMinutes, previewMinutes } from "@/server/services/meetings";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

const ATA = [
  "Decisão: adiar lançamento para janeiro",
  "- [ ] Enviar proposta (@Ana) até sexta",
  "- [ ] Revisar contrato",
  "Ação: ligar para o fornecedor amanhã",
].join("\n");

let pg: PGlite;
let db: Database;
let ctx: ActorContext;
let other: ActorContext;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  const u = await createUser(pg, "ata@reuniao.test");
  const o = await createUser(pg, "outro@reuniao.test");
  // Segunda-feira 30/11/2026, 10h em São Paulo.
  ctx = { userId: u.id, workspaceId: u.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-11-30T13:00:00Z"), channel: "dashboard" };
  other = { ...ctx, userId: o.id, workspaceId: o.personalWorkspaceId };
});

describe("ata de reunião → tarefas (AG-03)", () => {
  it("prévia não grava nada", async () => {
    const p = previewMinutes(ctx, ATA);
    expect(p.actions.map((a) => a.title)).toEqual(["Enviar proposta", "Revisar contrato", "ligar para o fornecedor"]);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from tasks")).rows;
    expect(n).toBe(0);
  });

  it("cria só os itens escolhidos, privados, com prazo no fuso e decisões nas notas; reenviar não duplica", async () => {
    const r1 = await db.asUser(ctx.userId, (q) => createTasksFromMinutes({ q, ctx }, { text: ATA, meetingTitle: "Planejamento", lines: [2, 4] }));
    const r2 = await db.asUser(ctx.userId, (q) => createTasksFromMinutes({ q, ctx }, { text: ATA, meetingTitle: "Planejamento", lines: [2, 4] }));
    expect(r1).toEqual({ created: 2, existing: 0 });
    expect(r2).toEqual({ created: 0, existing: 2 });
    const rows = (await pg.query<{ title: string; visibility: string; due: string | null; notes: string; tags: string[] }>(
      "select title, visibility, to_char(due_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') as due, notes, tags from tasks where owner_id = $1 order by title",
      [ctx.userId],
    )).rows;
    expect(rows.map((r) => [r.title, r.visibility, r.due])).toEqual([
      ["Enviar proposta", "private", "2026-12-04 18:00"],
      ["ligar para o fornecedor", "private", "2026-12-01 18:00"],
    ]);
    expect(rows[0].notes).toContain("Responsável citado na ata: Ana");
    expect(rows[0].notes).toContain("adiar lançamento para janeiro");
    expect(rows[0].tags).toEqual(["reuniao"]);
  });

  it("sem item escolhido ou texto vazio: erro claro, nada gravado", async () => {
    await expect(db.asUser(ctx.userId, (q) => createTasksFromMinutes({ q, ctx }, { text: ATA, lines: [99] }))).rejects.toThrow(/ao menos um item/);
    expect(() => previewMinutes(ctx, "   ")).toThrow(/Cole a ata/);
  });

  it("tarefas criadas não aparecem para outro usuário", async () => {
    const seen = await db.asUser(other.userId, (q) => q.query("select id from tasks where tags @> array['reuniao']"));
    expect(seen).toEqual([]);
  });
});
