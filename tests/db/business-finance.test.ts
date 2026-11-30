import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import * as biz from "@/server/services/business-finance";
import { asAnon, asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

type U = { id: string; personalWorkspaceId: string };
let pg: PGlite;
let db: Database;
let dono: U, fin: U, contador: U, colab: U, visita: U, fora: U;
let empresa: string, outra: string;
const NOW = new Date("2026-11-30T15:00:00Z");
const ctxFor = (u: U, ws = empresa): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: NOW, channel: "dashboard" });
const as = <T>(u: U, fn: (d: { q: Queryable; ctx: ActorContext }) => Promise<T>, ws = empresa) => db.asUser(u.id, (q) => fn({ q, ctx: ctxFor(u, ws) }));

let cat: Record<string, string>;
let comercial: string;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  [dono, fin, contador, colab, visita, fora] = await Promise.all(["dono", "fin", "contador", "colab", "visita", "fora"].map((n) => createUser(pg, `${n}@biz.test`)));
  empresa = await asUser(pg, dono.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Empresa', 'business') as id")).rows[0].id);
  outra = await asUser(pg, fora.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Outra', 'business') as id")).rows[0].id);
  for (const [u, role, email] of [[fin, "finance", "fin"], [contador, "accountant", "contador"], [colab, "member", "colab"], [visita, "viewer", "visita"]] as const) {
    const inv = await db.asUser(dono.id, (q) => createInvitation(q, { workspaceId: empresa, invitedBy: dono.id, email: `${email}@biz.test`, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
  cat = Object.fromEntries((await as(dono, (d) => biz.listBizCategories(d))).map((c) => [c.name, c.id]));
});

describe("cadastros", () => {
  it("workspace empresarial/profissional nasce com plano gerencial de categorias", async () => {
    const autonomo = await asUser(pg, dono.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Autônomo', 'professional') as id")).rows[0].id);
    expect((await as(dono, (d) => biz.listBizCategories(d), autonomo)).length).toBe(9);
    expect(Object.keys(cat)).toEqual(expect.arrayContaining(["Vendas de produtos e serviços", "Impostos sobre vendas", "Pessoal", "Juros e tarifas bancárias"]));
    await expect(as(dono, (d) => biz.createCostCenter(d, { name: "X" }), dono.personalWorkspaceId)).rejects.toThrow(/empresariais/);
  });

  it("financeiro cria centros de custo e categorias; nome duplicado é recusado", async () => {
    comercial = await as(fin, (d) => biz.createCostCenter(d, { name: "Comercial", code: "CC01" }));
    await as(fin, (d) => biz.createCostCenter(d, { name: "Administrativo" }));
    await expect(as(fin, (d) => biz.createCostCenter(d, { name: "comercial" }))).rejects.toThrow(/Já existe/);
    cat.Consultoria = await as(fin, (d) => biz.createBizCategory(d, { name: "Consultoria", group: "gross_revenue" }));
    expect((await as(visita, (d) => biz.listCostCenters(d))).map((c) => c.name)).toEqual(["Administrativo", "Comercial"]);
  });
});

describe("títulos, baixa parcial/total, estorno e cancelamento", () => {
  let receber: string, pagar: string;

  it("cria título a receber e a pagar; categoria do tipo errado e centro de outro workspace são recusados", async () => {
    receber = (await as(fin, (d) => biz.createTitle(d, {
      kind: "receivable", description: "Projeto ACME", counterpartyName: "ACME", amountCents: 1_000_000,
      competenceDate: "2026-10-25", dueDate: "2026-11-10", categoryId: cat.Consultoria, costCenterId: comercial, idempotencyKey: "nf-1",
    }))).id;
    expect((await as(fin, (d) => biz.createTitle(d, { kind: "receivable", description: "Projeto ACME", amountCents: 1_000_000, competenceDate: "2026-10-25", dueDate: "2026-11-10", idempotencyKey: "nf-1" }))))
      .toEqual({ id: receber, created: false });
    pagar = (await as(fin, (d) => biz.createTitle(d, {
      kind: "payable", description: "Aluguel novembro", counterpartyName: "Imobiliária", amountCents: 300_000,
      competenceDate: "2026-11-01", dueDate: "2026-12-05", categoryId: cat["Ocupação e utilidades"],
    }))).id;
    await expect(as(fin, (d) => biz.createTitle(d, { kind: "payable", description: "x", amountCents: 1, competenceDate: "2026-11-01", dueDate: "2026-11-01", categoryId: cat.Consultoria })))
      .rejects.toThrow(/Categoria inválida/);
    const [foreignCc] = (await asUser(pg, fora.id, (tx) => tx.query<{ id: string }>("insert into biz_cost_centers (workspace_id, name) values ($1, 'Deles') returning id", [outra]))).rows;
    await expect(as(fin, (d) => biz.createTitle(d, { kind: "payable", description: "x", amountCents: 1, competenceDate: "2026-11-01", dueDate: "2026-11-01", costCenterId: foreignCc.id })))
      .rejects.toThrow(/Centro de custo inválido/);
    await expect(as(fin, (d) => biz.createTitle(d, { kind: "payable", description: "x", amountCents: 0, competenceDate: "2026-11-01", dueDate: "2026-11-01" }))).rejects.toThrow(/Valor inválido/);
  });

  it("vencidos destacados e resumo de contas", async () => {
    const titles = await as(fin, (d) => biz.listTitles(d));
    expect(titles.find((t) => t.id === receber)).toMatchObject({ overdue: true, status: "open", open_cents: 1_000_000, category_name: "Consultoria", cost_center_name: "Comercial" });
    expect(titles.find((t) => t.id === pagar)?.overdue).toBe(false);
    const s = biz.summarize(titles, "2026-11-30");
    expect(s).toMatchObject({ receivableOpenCents: 1_000_000, receivableOverdueCents: 1_000_000, payableOpenCents: 300_000, overdueCount: 1, dueNext7Cents: { payable: 300_000, receivable: 0 } });
  });

  it("baixa parcial, depois total (saldo); excesso e título quitado são recusados", async () => {
    const r1 = await as(fin, (d) => biz.registerPayment(d, receber, { amountCents: 400_000, paidOn: "2026-11-12", method: "pix" }));
    expect(r1).toMatchObject({ status: "partial", paidCents: 400_000, openCents: 600_000, created: true });
    await expect(as(fin, (d) => biz.registerPayment(d, receber, { amountCents: 600_001 }))).rejects.toThrow(/maior que o saldo/);
    // Mesmo pulando a validação do servidor, o banco recusa.
    await expect(asUser(pg, fin.id, (tx) => tx.query("select * from public.biz_register_payment($1, 600001, '2026-11-30', null, null, null)", [receber]))).rejects.toThrow(/maior que o saldo/);
    const r2 = await as(fin, (d) => biz.registerPayment(d, receber, { paidOn: "2026-12-03", idempotencyKey: "pix-2" }));
    expect(r2).toMatchObject({ status: "paid", paidCents: 1_000_000, openCents: 0, created: true });
    expect((await as(fin, (d) => biz.registerPayment(d, receber, { paidOn: "2026-12-03", idempotencyKey: "pix-2" }))).created).toBe(false);
    await expect(as(fin, (d) => biz.registerPayment(d, receber, { amountCents: 1 }))).rejects.toThrow(/quitado/);
    const t = (await as(fin, (d) => biz.listTitles(d, { status: "paid" }))).find((x) => x.id === receber);
    expect(t).toMatchObject({ status: "paid", overdue: false, last_paid_on: "2026-12-03" });
    const [audit] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where action = 'biz.title.payment' and resource_id = $1", [receber])).rows;
    expect(audit.n).toBe(2);
  });

  it("estorno reabre o saldo; cancelamento só sem baixas; cancelado não recebe baixa", async () => {
    const pays = await as(fin, (d) => biz.listTitlePayments(d, receber));
    expect(await as(fin, (d) => biz.reversePayment(d, pays[1].id))).toBe("partial");
    await expect(as(fin, (d) => biz.reversePayment(d, pays[1].id))).rejects.toThrow(/já estornada/);
    await expect(as(fin, (d) => biz.cancelTitle(d, receber))).rejects.toThrow(/Estorne/);
    await as(fin, (d) => biz.registerPayment(d, receber, { paidOn: "2026-12-03" }));

    const extra = (await as(fin, (d) => biz.createTitle(d, { kind: "payable", description: "Fornecedor cancelado", amountCents: 50_000, competenceDate: "2026-11-15", dueDate: "2026-11-20" }))).id;
    await as(fin, (d) => biz.cancelTitle(d, extra, "Pedido desfeito"));
    await expect(as(fin, (d) => biz.registerPayment(d, extra, {}))).rejects.toThrow(/cancelado/);
    expect((await as(fin, (d) => biz.listTitles(d, { status: "cancelled" }))).map((t) => t.id)).toEqual([extra]);
  });

  it("saldo e status não são editáveis diretamente; valor não fica abaixo do pago", async () => {
    await expect(asUser(pg, fin.id, (tx) => tx.query("update biz_titles set paid_cents = 0, status = 'open' where id = $1", [receber]))).rejects.toThrow(/permission denied/);
    await expect(asUser(pg, fin.id, (tx) => tx.query("insert into biz_title_payments (workspace_id, title_id, amount_cents, paid_on) values ($1, $2, 1, current_date)", [empresa, pagar]))).rejects.toThrow(/permission denied/);
    await expect(as(fin, (d) => biz.updateTitle(d, receber, { description: "Projeto ACME", amountCents: 900_000, competenceDate: "2026-10-25", dueDate: "2026-11-10" })))
      .rejects.toThrow(/abaixo do que já foi pago/);
    await as(fin, (d) => biz.updateTitle(d, pagar, { description: "Aluguel novembro", amountCents: 320_000, competenceDate: "2026-11-01", dueDate: "2026-12-05", categoryId: cat["Ocupação e utilidades"] }));
    await as(fin, (d) => biz.registerPayment(d, pagar, { amountCents: 120_000, paidOn: "2026-11-28" }));
  });

  describe("DRE gerencial (dados reais do banco)", () => {
    it("competência: receita de outubro em outubro; caixa: pelos meses das baixas", async () => {
      const outComp = await as(contador, (d) => biz.dre(d, "2026-10", "accrual"));
      expect(outComp.revenueCents).toBe(1_000_000);
      expect(outComp.byCostCenter).toEqual([{ costCenterId: comercial, name: "Comercial", revenueCents: 1_000_000, expenseCents: 0, resultCents: 1_000_000 }]);
      expect((await as(contador, (d) => biz.dre(d, "2026-10", "cash"))).revenueCents).toBe(0);

      const novComp = await as(contador, (d) => biz.dre(d, "2026-11", "accrual"));
      expect(novComp).toMatchObject({ revenueCents: 0, expenseCents: 320_000, resultCents: -320_000 }); // cancelado (50.000) não entra
      const novCaixa = await as(contador, (d) => biz.dre(d, "2026-11", "cash"));
      expect(novCaixa).toMatchObject({ revenueCents: 400_000, expenseCents: 120_000, resultCents: 280_000 }); // parciais do mês
      expect(novCaixa.byCategory.map((c) => [c.name, c.cents])).toEqual([["Consultoria", 400_000], ["Ocupação e utilidades", 120_000]]);
      const dezCaixa = await as(contador, (d) => biz.dre(d, "2026-12", "cash"));
      expect(dezCaixa.revenueCents).toBe(600_000); // baixa estornada de 03/12 não conta, a refeita sim
    });

    it("mês ou regime inválidos são recusados", async () => {
      await expect(as(fin, (d) => biz.dre(d, "2026-13", "cash"))).rejects.toThrow(/Mês inválido/);
      await expect(as(fin, (d) => biz.dre(d, "2026-11", "x" as never))).rejects.toThrow(/Regime inválido/);
    });
  });

  describe("permissões e isolamento", () => {
    it("contador e visualizador leem mas não escrevem", async () => {
      for (const u of [contador, visita]) {
        expect((await as(u, (d) => biz.listTitles(d, { status: "all" }))).length).toBe(3);
        await expect(as(u, (d) => biz.registerPayment(d, pagar, { amountCents: 1 }))).rejects.toThrow(/Sem permissão/);
        await expect(as(u, (d) => biz.createTitle(d, { kind: "payable", description: "x", amountCents: 1, competenceDate: "2026-11-01", dueDate: "2026-11-01" }))).rejects.toThrow(/Sem permissão/);
        await expect(asUser(pg, u.id, (tx) => tx.query("select * from public.biz_register_payment($1, 1, '2026-11-30', null, null, null)", [pagar]))).rejects.toThrow(/Sem permissão/);
        await expect(asUser(pg, u.id, (tx) => tx.query("insert into biz_titles (workspace_id, kind, description, amount_cents, competence_date, due_date) values ($1, 'payable', 'x', 1, current_date, current_date)", [empresa])))
          .rejects.toThrow(/row-level security/);
      }
    });

    it("financeiro empresarial não expõe lançamentos pessoais privados de outros membros", async () => {
      await asUser(pg, colab.id, (tx) => tx.query(
        "insert into transactions (workspace_id, owner_id, visibility, kind, description, amount_cents, occurred_on) values ($1, $2, 'private', 'expense', 'Farmácia pessoal', 4200, '2026-11-20')",
        [empresa, colab.id],
      ));
      const d = await as(fin, (x) => biz.dre(x, "2026-11", "accrual"));
      expect(d.expenseCents).toBe(320_000);
      expect((await asUser(pg, fin.id, (tx) => tx.query("select 1 from transactions where description = 'Farmácia pessoal'"))).rows).toEqual([]);
    });

    it("membro de outro workspace não vê nada nem baixa", async () => {
      expect(await as(fora, (d) => biz.listTitles(d, { status: "all" }))).toEqual([]);
      for (const t of ["biz_titles", "biz_title_payments", "biz_cost_centers", "biz_categories"]) {
        expect((await asUser(pg, fora.id, (tx) => tx.query(`select 1 from ${t} where workspace_id = $1`, [empresa]))).rows).toEqual([]);
      }
      await expect(asUser(pg, fora.id, (tx) => tx.query("select * from public.biz_register_payment($1, 1, '2026-11-30', null, null, null)", [pagar]))).rejects.toThrow(/não encontrado/);
      await expect(asUser(pg, fora.id, (tx) => tx.query("select public.biz_cancel_title($1, null)", [pagar]))).rejects.toThrow(/não encontrado/);
      await expect(as(fora, (d) => biz.dre(d, "2026-11", "cash"), empresa)).rejects.toThrow(/Sem permissão/);
      expect((await as(fora, (d) => biz.dre(d, "2026-11", "cash"), outra)).revenueCents).toBe(0);
    });

    it("anônimo não acessa", async () => {
      await expect(asAnon(pg, (tx) => tx.query("select 1 from biz_titles"))).rejects.toThrow(/permission denied/);
    });

    it("exclusão: só título sem baixas e com finance.delete", async () => {
      await expect(asUser(pg, fin.id, (tx) => tx.query("delete from biz_titles where id = $1 returning id", [pagar]))).resolves.toMatchObject({ rows: [] });
      const t = (await as(fin, (d) => biz.createTitle(d, { kind: "payable", description: "Lançado errado", amountCents: 10, competenceDate: "2026-11-01", dueDate: "2026-11-01" }))).id;
      expect((await asUser(pg, visita.id, (tx) => tx.query("delete from biz_titles where id = $1 returning id", [t]))).rows).toEqual([]);
      expect((await asUser(pg, fin.id, (tx) => tx.query("delete from biz_titles where id = $1 returning id", [t]))).rows).toEqual([{ id: t }]);
    });
  });
});
