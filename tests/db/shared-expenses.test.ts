import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { acceptInvitation, createInvitation, memberPermissions, myPermissions, setMemberPermissions } from "@/server/services/members";
import {
  confirmSettlement, deleteSharedExpense, listSettlements, listSharedExpenses, myBalances, recordSettlement, registerSharedExpense,
} from "@/server/services/shared-expenses";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

type U = { id: string; personalWorkspaceId: string };
let pg: PGlite;
let db: Database;
let ana: U, bia: U, caio: U, visita: U, fora: U;
let casa: string;
const ctx = (u: U): ActorContext => ({ userId: u.id, workspaceId: casa, timezone: "America/Sao_Paulo", now: new Date("2026-11-29T15:00:00Z"), channel: "dashboard" });
const as = <T>(u: U, fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) => db.asUser(u.id, (q) => fn({ q, ctx: ctx(u) }));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  [ana, bia, caio, visita, fora] = await Promise.all(["ana", "bia", "caio", "visita", "fora"].map((n) => createUser(pg, `${n}@fam.test`)));
  casa = await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  for (const [u, role] of [[bia, "family"], [caio, "family"], [visita, "viewer"]] as const) {
    const email = `${["bia", "caio", "visita"][[bia, caio, visita].indexOf(u)]}@fam.test`;
    const inv = await db.asUser(ana.id, (q) => createInvitation(q, { workspaceId: casa, invitedBy: ana.id, email, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
});

describe("permissões individuais (Membros)", () => {
  it("Familiar registra despesa dividida sem ganhar escrita no financeiro (privilégio mínimo)", async () => {
    const perms = await db.asUser(bia.id, (q) => myPermissions(q, casa));
    expect(perms.shared_expenses).toEqual(expect.arrayContaining(["read", "write"]));
    expect(perms.finance).not.toContain("write");
    await expect(asUser(pg, bia.id, (tx) => tx.query(
      "insert into transactions (workspace_id, owner_id, visibility, kind, description, amount_cents, occurred_on) values ($1, $2, 'workspace', 'expense', 'x', 100, current_date)",
      [casa, bia.id],
    ))).rejects.toThrow();
  });

  it("titular ajusta permissões pela função validada; JSON livre e autoedição são recusados", async () => {
    await db.asUser(ana.id, (q) => setMemberPermissions(q, casa, caio.id, { shared_expenses: { write: false } }));
    expect((await db.asUser(caio.id, (q) => myPermissions(q, casa))).shared_expenses).not.toContain("write");
    const eff = await db.asUser(ana.id, (q) => memberPermissions(q, casa, caio.id));
    expect(eff.find((p) => p.module === "shared_expenses" && p.action === "write")).toMatchObject({ allowed: false, overridden: true });
    await expect(db.asUser(ana.id, (q) => setMemberPermissions(q, casa, caio.id, { finance: { hack: true } } as never))).rejects.toThrow(/inválida/);
    await expect(db.asUser(ana.id, (q) => setMemberPermissions(q, casa, ana.id, {}))).rejects.toThrow(/próprias/);
    await expect(db.asUser(bia.id, (q) => setMemberPermissions(q, casa, caio.id, { finance: { write: true } }))).rejects.toThrow(/Sem permissão/);
    await expect(asUser(pg, ana.id, (tx) => tx.query("update workspace_members set permissions = '{}' where user_id = $1", [caio.id]))).rejects.toThrow(/permission denied/);
    // Volta ao padrão do papel.
    await db.asUser(ana.id, (q) => setMemberPermissions(q, casa, caio.id, {}));
    expect((await db.asUser(caio.id, (q) => myPermissions(q, casa))).shared_expenses).toContain("write");
    const [audit] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where action = 'workspace.member.permissions_changed'")).rows;
    expect(audit.n).toBe(2);
  });
});

describe("despesas compartilhadas (FAM-01)", () => {
  let mercado: string;
  let caioPaid = 0;

  it("quem pagou registra; divisão igual soma exata; idempotente", async () => {
    const r = await as(ana, (d) => registerSharedExpense(d, { description: "Mercado", amountCents: 30001, rule: { mode: "equal", members: [ana.id, bia.id, caio.id] }, idempotencyKey: "m-1" }));
    mercado = r.id;
    expect(r.created).toBe(true);
    expect((await as(ana, (d) => registerSharedExpense(d, { description: "Mercado", amountCents: 30001, rule: { mode: "equal", members: [ana.id, bia.id, caio.id] }, idempotencyKey: "m-1" }))).created).toBe(false);
    const shares = (await pg.query<{ s: string }>("select sum(amount_cents)::text as s from shared_expense_shares where expense_id = $1", [mercado])).rows[0];
    expect(shares.s).toBe("30001");
    const [n] = (await pg.query<{ n: number }>("select count(*)::int as n from notification_outbox where kind = 'shared_expense.created'")).rows;
    expect(n.n).toBe(2); // bia e caio, não quem pagou
  });

  it("saldos par-a-par e acerto confirmado só por quem recebe", async () => {
    await as(bia, (d) => registerSharedExpense(d, { description: "Gás", amountCents: 12000, rule: { mode: "exact", shares: { [ana.id]: 6000, [bia.id]: 6000 } } }));
    // Parte de cada um no Mercado (a sobra de 1 centavo vai ao menor id — determinístico).
    const part = Object.fromEntries((await pg.query<{ user_id: string; c: number }>("select user_id, amount_cents::int as c from shared_expense_shares where expense_id = $1", [mercado])).rows.map((r) => [r.user_id, r.c]));
    const anaView = await as(ana, (d) => myBalances(d));
    // Ana recebe a parte da bia (menos os 60,00 do gás que deve a ela) e a parte do caio.
    expect(Object.fromEntries(anaView.people.map((p) => [p.userId, p.cents]))).toEqual({ [bia.id]: part[bia.id] - 6000, [caio.id]: part[caio.id] });
    expect(anaView.netCents).toBe(part[bia.id] - 6000 + part[caio.id]);
    const caioView = await as(caio, (d) => myBalances(d));
    expect(caioView.people).toEqual([{ userId: ana.id, cents: -part[caio.id] }]); // caio não vê nada sobre o gás da bia
    expect(caioView.suggestions).toEqual([{ from: caio.id, to: ana.id, cents: part[caio.id] }]);

    const sid = await as(caio, (d) => recordSettlement(d, ana.id, part[caio.id], "Pix"));
    expect((await as(ana, (d) => myBalances(d))).people.find((p) => p.userId === caio.id)?.cents).toBe(part[caio.id]); // pendente não conta
    expect(await as(caio, (d) => confirmSettlement(d, sid))).toBe(false); // quem pagou não confirma
    expect(await as(ana, (d) => confirmSettlement(d, sid))).toBe(true);
    expect((await as(caio, (d) => myBalances(d))).people).toEqual([]);
    caioPaid = part[caio.id];
  });

  it("privacidade: despesa só aparece para quem pagou ou participa", async () => {
    expect((await as(caio, (d) => listSharedExpenses(d))).map((e) => e.description)).toEqual(["Mercado"]);
    expect((await as(visita, (d) => listSharedExpenses(d)))).toEqual([]);
    expect(await as(fora, (d) => listSharedExpenses(d))).toEqual([]);
    expect((await as(caio, (d) => listSettlements(d))).length).toBe(1);
    expect(await as(bia, (d) => listSettlements(d))).toEqual([]);
  });

  it("bloqueios: pagar em nome de outro, não membro, partes que não somam, visualizador", async () => {
    await expect(as(ana, (d) => registerSharedExpense(d, { description: "x", amountCents: 100, rule: { mode: "equal", members: [ana.id, fora.id] } }))).rejects.toThrow(/não é membro/);
    await expect(as(ana, (d) => registerSharedExpense(d, { description: "x", amountCents: 100, rule: { mode: "exact", shares: { [ana.id]: 50, [bia.id]: 49 } } }))).rejects.toThrow(/somar/);
    await expect(as(visita, (d) => registerSharedExpense(d, { description: "x", amountCents: 100, rule: { mode: "equal", members: [visita.id, ana.id] } }))).rejects.toThrow(/Sem permissão/);
    await expect(asUser(pg, bia.id, (tx) => tx.query("select * from public.register_shared_expense($1, $2, 'Forjada', 100, '2026-11-29', 'equal', $3, null, null)",
      [casa, ana.id, JSON.stringify([{ userId: bia.id, cents: 100 }])]))).rejects.toThrow(/você pagou/);
    await expect(asUser(pg, bia.id, (tx) => tx.query("insert into shared_expense_shares (expense_id, workspace_id, user_id, amount_cents) values ($1, $2, $3, 1)", [mercado, casa, bia.id]))).rejects.toThrow();
    await expect(as(caio, (d) => recordSettlement(d, fora.id, 100))).rejects.toThrow(/não é membro/);
    await expect(asUser(pg, caio.id, (tx) => tx.query("update settlements set amount_cents = 1"))).rejects.toThrow(/permission denied/);
  });

  it("exclusão lógica só por quem criou/pagou; some dos saldos", async () => {
    expect(await as(bia, (d) => deleteSharedExpense(d, mercado))).toBe(false);
    expect(await as(ana, (d) => deleteSharedExpense(d, mercado))).toBe(true);
    // Sem a despesa, o acerto confirmado que o caio pagou vira crédito dele com a ana (nada é apagado em silêncio).
    expect((await as(caio, (d) => myBalances(d))).people).toEqual([{ userId: ana.id, cents: caioPaid }]);
  });
});
