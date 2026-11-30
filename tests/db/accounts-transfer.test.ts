import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { handleUserMessage } from "@/server/ai/orchestrator";
import { createAccount, listAccounts, matchAccount, transferBetweenAccounts } from "@/server/services/accounts";
import { monthSummary } from "@/server/services/finance";
import { realizedBalance } from "@/server/services/planning";
import { computeNetWorth } from "@/server/services/patrimony";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

let pg: PGlite;
let db: Database;
let ana: { id: string; personalWorkspaceId: string };
let beto: { id: string; personalWorkspaceId: string };
let casa: string;
const NOW = new Date("2026-11-30T15:00:00Z");
const ctx = (userId: string, workspaceId: string): ActorContext => ({ userId, workspaceId, timezone: "America/Sao_Paulo", now: NOW, channel: "dashboard" });

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@contas.test");
  beto = await createUser(pg, "beto@contas.test");
  casa = await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  const inv = await db.asUser(ana.id, (q) => createInvitation(q, { workspaceId: casa, invitedBy: ana.id, email: "beto@contas.test", role: "member" }));
  await db.asUser(beto.id, (q) => acceptInvitation(q, inv.token));
});

describe("contas manuais e transferência própria (F2/F19)", () => {
  const c = () => ctx(ana.id, ana.personalWorkspaceId);

  it("cria contas com saldo inicial (inclusive negativo); nome repetido recusado", async () => {
    await db.asUser(ana.id, (q) => createAccount({ q, ctx: c() }, { name: "Nubank", kind: "checking", openingBalanceCents: 200_000 }));
    await db.asUser(ana.id, (q) => createAccount({ q, ctx: c() }, { name: "Caixa Poupança", kind: "savings", openingBalanceCents: 0 }));
    await db.asUser(ana.id, (q) => createAccount({ q, ctx: c() }, { name: "Cheque especial", kind: "other", openingBalanceCents: -5_000 }));
    await expect(db.asUser(ana.id, (q) => createAccount({ q, ctx: c() }, { name: "nubank", kind: "checking", openingBalanceCents: 0 }))).rejects.toThrow(/mesmo nome|esse nome/);
    const list = await db.asUser(ana.id, (q) => listAccounts({ q, ctx: c() }));
    expect(list.map((a) => [a.name, a.balance_cents])).toEqual([["Caixa Poupança", 0], ["Cheque especial", -5_000], ["Nubank", 200_000]]);
  });

  it("transferência move saldo entre contas, não é despesa/receita, não muda o total e não duplica", async () => {
    const before = await db.asUser(ana.id, async (q) => ({ month: await monthSummary({ q, ctx: c() }), total: await realizedBalance({ q, ctx: c() }), nw: await computeNetWorth({ q, ctx: c() }) }));
    const list = await db.asUser(ana.id, (q) => listAccounts({ q, ctx: c() }));
    const nu = matchAccount(list, "nubank")!;
    const cx = matchAccount(list, "caixa")!;
    expect(matchAccount(list, "c")).toBeNull(); // ambíguo não chuta
    const input = { fromId: nu.id, toId: cx.id, amountCents: 50_000, idempotencyKey: "k1" };
    expect((await db.asUser(ana.id, (q) => transferBetweenAccounts({ q, ctx: c() }, input))).created).toBe(true);
    expect((await db.asUser(ana.id, (q) => transferBetweenAccounts({ q, ctx: c() }, input))).created).toBe(false);

    const after = await db.asUser(ana.id, async (q) => ({ month: await monthSummary({ q, ctx: c() }), total: await realizedBalance({ q, ctx: c() }), nw: await computeNetWorth({ q, ctx: c() }), list: await listAccounts({ q, ctx: c() }) }));
    expect(after.list.find((a) => a.id === nu.id)?.balance_cents).toBe(150_000);
    expect(after.list.find((a) => a.id === cx.id)?.balance_cents).toBe(50_000);
    expect(after.month.expenseCents).toBe(before.month.expenseCents);
    expect(after.month.incomeCents).toBe(before.month.incomeCents);
    expect(after.total).toBe(before.total);
    expect(after.nw.netWorthCents).toBe(before.nw.netWorthCents);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from transactions where kind = 'transfer' and internal_transfer")).rows;
    expect(n).toBe(2);
  });

  it("validações: mesma conta, valor inválido, conta de outra pessoa ou de outro workspace", async () => {
    const list = await db.asUser(ana.id, (q) => listAccounts({ q, ctx: c() }));
    const [a1, a2] = list;
    await expect(db.asUser(ana.id, (q) => transferBetweenAccounts({ q, ctx: c() }, { fromId: a1.id, toId: a1.id, amountCents: 1 }))).rejects.toThrow(/diferentes/);
    await expect(db.asUser(ana.id, (q) => transferBetweenAccounts({ q, ctx: c() }, { fromId: a1.id, toId: a2.id, amountCents: 0 }))).rejects.toThrow(/Valor/);
    // Beto não enxerga contas privadas da Ana em outro workspace.
    await expect(db.asUser(beto.id, (q) => transferBetweenAccounts({ q, ctx: ctx(beto.id, beto.personalWorkspaceId) }, { fromId: a1.id, toId: a2.id, amountCents: 100 }))).rejects.toThrow(/não encontrada/);

    // No workspace da família: conta compartilhada da Ana é visível ao Beto, mas ele não pode transferir dela.
    const shared = await db.asUser(ana.id, (q) => createAccount({ q, ctx: ctx(ana.id, casa) }, { name: "Conta da casa", kind: "checking", openingBalanceCents: 10_000, visibility: "workspace" }));
    const betoAcc = await db.asUser(beto.id, (q) => createAccount({ q, ctx: ctx(beto.id, casa) }, { name: "Carteira Beto", kind: "cash", openingBalanceCents: 0 }));
    expect((await db.asUser(beto.id, (q) => listAccounts({ q, ctx: ctx(beto.id, casa) }))).map((x) => x.name)).toContain("Conta da casa");
    await expect(db.asUser(beto.id, (q) => transferBetweenAccounts({ q, ctx: ctx(beto.id, casa) }, { fromId: shared, toId: betoAcc, amountCents: 100 }))).rejects.toThrow(/contas suas/);
  });

  it("IA registra 'transferi 500 da Nubank pra Caixa' sem duplicar e pede ajuda se a conta não existe", async () => {
    let n = 0;
    const msg = (text: string) => ({ provider: "dashboard" as const, providerMessageId: `tr-${++n}`, text });
    const model = new ScriptedModel(() => ({ functionCalls: [{ name: "transfer_between_accounts", args: { from_account: "Nubank", to_account: "Caixa", amount: 500, relative_day: "hoje" } }] }));
    const m = msg("transferi 500 da Nubank pra Caixa");
    await handleUserMessage({ db, ctx: c(), model, google: null }, m);
    await handleUserMessage({ db, ctx: c(), model, google: null }, m);
    const [{ n: legs }] = (await pg.query<{ n: number }>("select count(*)::int as n from transactions where kind = 'transfer' and workspace_id = $1 and amount_cents = 50000", [ana.personalWorkspaceId])).rows;
    expect(legs).toBe(4); // 2 do teste anterior + 2 desta mensagem (reenvio não duplicou)

    const unknown = new ScriptedModel(() => ({ functionCalls: [{ name: "transfer_between_accounts", args: { from_account: "Itaú", to_account: "Caixa", amount: 10 } }] }));
    await handleUserMessage({ db, ctx: c(), model: unknown, google: null }, msg("transferi 10 do Itaú pra Caixa"));
    const [r] = (await pg.query<{ result: { summary: string } }>("select result from ai_tool_executions order by created_at desc limit 1")).rows;
    expect(r.result.summary).toMatch(/Não encontrei "Itaú"/);
  });
});
