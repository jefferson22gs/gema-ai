import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { acceptInvitation, createInvitation, setMemberPermissions } from "@/server/services/members";
import * as crm from "@/server/services/crm";
import { asAnon, asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

type U = { id: string; personalWorkspaceId: string };
let pg: PGlite;
let db: Database;
let dono: U, gestor: U, colab: U, visita: U, fora: U;
let empresa: string, outra: string;
const NOW = new Date("2026-11-30T15:00:00Z");
const ctxFor = (u: U, ws = empresa): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now: NOW, channel: "dashboard" });
const as = <T>(u: U, fn: (d: { q: Queryable; ctx: ActorContext }) => Promise<T>, ws = empresa) => db.asUser(u.id, (q) => fn({ q, ctx: ctxFor(u, ws) }));

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  [dono, gestor, colab, visita, fora] = await Promise.all(["dono", "gestor", "colab", "visita", "fora"].map((n) => createUser(pg, `${n}@crm.test`)));
  empresa = await asUser(pg, dono.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Empresa', 'business') as id")).rows[0].id);
  outra = await asUser(pg, fora.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Outra', 'business') as id")).rows[0].id);
  for (const [u, role, email] of [[gestor, "manager", "gestor"], [colab, "member", "colab"], [visita, "viewer", "visita"]] as const) {
    const inv = await db.asUser(dono.id, (q) => createInvitation(q, { workspaceId: empresa, invitedBy: dono.id, email: `${email}@crm.test`, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
});

describe("pipeline padrão e estágios configuráveis", () => {
  it("workspace empresarial nasce com os 6 estágios padrão; família/pessoal não", async () => {
    const stages = await as(dono, (d) => crm.listStages(d));
    expect(stages.map((s) => [s.name, s.outcome])).toEqual([
      ["Novo", "open"], ["Qualificado", "open"], ["Proposta", "open"], ["Negociação", "open"], ["Ganho", "won"], ["Perdido", "lost"],
    ]);
    const familia = await asUser(pg, dono.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
    expect((await pg.query("select 1 from crm_stages where workspace_id = $1", [familia])).rows).toEqual([]);
    await expect(as(dono, (d) => crm.createAccount(d, { name: "X" }), familia)).rejects.toThrow(/empresariais/);
    await expect(as(dono, (d) => crm.createAccount(d, { name: "X" }), dono.personalWorkspaceId)).rejects.toThrow(/empresariais/);
  });

  it("gestor cria, renomeia e arquiva estágio; nome duplicado é recusado", async () => {
    const id = await as(gestor, (d) => crm.createStage(d, { name: "Demonstração" }));
    const stages = await as(gestor, (d) => crm.listStages(d));
    expect(stages.find((s) => s.id === id)?.position).toBe(50); // depois do último estágio em aberto (40)
    await as(gestor, (d) => crm.updateStage(d, id, { name: "Demo", position: 35 }));
    expect((await as(gestor, (d) => crm.listStages(d))).map((s) => s.name).slice(2, 4)).toEqual(["Proposta", "Demo"]);
    await expect(as(gestor, (d) => crm.createStage(d, { name: "novo" }))).rejects.toThrow(/Já existe/);
    await as(gestor, (d) => crm.archiveStage(d, id));
    expect((await as(gestor, (d) => crm.listStages(d))).some((s) => s.id === id)).toBe(false);
  });
});

describe("clientes, oportunidades e mover estágio", () => {
  let acme: string, opp: string;
  let stage: Record<string, string>;

  beforeAll(async () => {
    stage = Object.fromEntries((await as(dono, (d) => crm.listStages(d))).map((s) => [s.name, s.id]));
  });

  it("CRUD de cliente com validação de CPF/CNPJ, telefone e responsável", async () => {
    acme = await as(gestor, (d) => crm.createAccount(d, { name: "ACME Ltda", company: "ACME", email: "Compras@Acme.com", phone: "(11) 98888-7777", taxId: "11.222.333/0001-81", responsibleId: colab.id }));
    const a = await as(colab, (d) => crm.getAccount(d, acme));
    expect(a).toMatchObject({ kind: "lead", email: "compras@acme.com", phone_e164: "+5511988887777", tax_id: "11222333000181", responsible_id: colab.id });
    await expect(as(gestor, (d) => crm.createAccount(d, { name: "Dup", taxId: "11222333000181" }))).rejects.toThrow(/CPF\/CNPJ/);
    await expect(as(gestor, (d) => crm.createAccount(d, { name: "Y", taxId: "11222333000182" }))).rejects.toThrow(/CPF\/CNPJ inválido/);
    await expect(as(gestor, (d) => crm.createAccount(d, { name: "Y", responsibleId: fora.id }))).rejects.toThrow(/não é membro/);
    await as(gestor, (d) => crm.updateAccount(d, acme, { name: "ACME S.A.", taxId: "11222333000181", responsibleId: colab.id }));
    expect((await as(gestor, (d) => crm.listAccounts(d, { search: "acme" }))).map((x) => x.name)).toEqual(["ACME S.A."]);
    expect(await as(gestor, (d) => crm.listAccounts(d, { search: "%" }))).toEqual([]); // curinga escapado
  });

  it("vínculo opcional com contato só do mesmo workspace", async () => {
    const [c] = (await asUser(pg, fora.id, (tx) => tx.query<{ id: string }>(
      "insert into contacts (workspace_id, owner_id, name) values ($1, $2, 'Contato de outro') returning id", [outra, fora.id],
    ))).rows;
    await expect(as(gestor, (d) => crm.createAccount(d, { name: "Z", contactId: c.id }))).rejects.toThrow(/Contato vinculado inválido/);
  });

  it("oportunidade nasce no primeiro estágio em aberto; mover estágio registra histórico", async () => {
    opp = await as(gestor, (d) => crm.createOpportunity(d, { accountId: acme, title: "Implantação", amountCents: 1_500_000, expectedCloseOn: "2026-12-20" }));
    let p = await as(gestor, (d) => crm.pipeline(d));
    expect(p.columns[0].stage.name).toBe("Novo");
    expect(p.columns[0].opportunities.map((o) => o.id)).toEqual([opp]);
    expect(p.openCents).toBe(1_500_000);

    await as(gestor, (d) => crm.moveOpportunity(d, opp, stage["Proposta"]));
    await expect(as(gestor, (d) => crm.moveOpportunity(d, opp, stage["Perdido"]))).rejects.toThrow(/motivo da perda/);
    await expect(asUser(pg, gestor.id, (tx) => tx.query("update crm_opportunities set stage_id = $2 where id = $1", [opp, stage["Perdido"]]))).rejects.toThrow(/motivo da perda/);
    await as(gestor, (d) => crm.moveOpportunity(d, opp, stage["Perdido"], "Preço acima do orçamento"));
    p = await as(gestor, (d) => crm.pipeline(d));
    expect(p.lostCents).toBe(1_500_000);
    expect(p.winRateBp).toBe(0);
    const [row] = (await pg.query<{ lost_reason: string; closed: boolean }>("select lost_reason, closed_at is not null as closed from crm_opportunities where id = $1", [opp])).rows;
    expect(row).toEqual({ lost_reason: "Preço acima do orçamento", closed: true });

    // Reaberta: motivo e fechamento são limpos. Ganho converte lead em cliente.
    await as(gestor, (d) => crm.moveOpportunity(d, opp, stage["Negociação"]));
    expect((await pg.query("select lost_reason, closed_at from crm_opportunities where id = $1", [opp])).rows[0]).toEqual({ lost_reason: null, closed_at: null });
    expect((await as(gestor, (d) => crm.moveOpportunity(d, opp, stage["Ganho"]))).outcome).toBe("won");
    expect((await as(gestor, (d) => crm.getAccount(d, acme)))?.kind).toBe("customer");
    const hist = await as(visita, (d) => crm.opportunityHistory(d, opp));
    expect(hist.map((h) => h.to_stage)).toEqual(["Ganho", "Negociação", "Perdido", "Proposta", "Novo"]);
    expect(hist.find((h) => h.to_stage === "Perdido")?.lost_reason).toBe("Preço acima do orçamento");
  });

  it("estágio de outro workspace e responsável de fora são recusados", async () => {
    const [foreignStage] = (await pg.query<{ id: string }>("select id from crm_stages where workspace_id = $1 limit 1", [outra])).rows;
    await expect(as(gestor, (d) => crm.moveOpportunity(d, opp, foreignStage.id))).rejects.toThrow(/Estágio inválido/);
    await expect(asUser(pg, gestor.id, (tx) => tx.query("update crm_opportunities set stage_id = $2 where id = $1", [opp, foreignStage.id]))).rejects.toThrow(/Estágio inválido/);
    await expect(as(gestor, (d) => crm.createOpportunity(d, { accountId: acme, title: "x", assigneeId: fora.id }))).rejects.toThrow(/não é membro/);
    await expect(as(gestor, (d) => crm.archiveStage(d, stage["Ganho"]))).rejects.toThrow(/Mova as oportunidades/);
  });

  describe("propostas", () => {
    let prop: string;

    it("itens com total calculado pela função pura e conferido no banco; numeração sequencial", async () => {
      prop = await as(gestor, (d) => crm.createProposal(d, { accountId: acme, opportunityId: opp, title: "Implantação fase 1" }));
      const t = await as(gestor, (d) => crm.setProposalItems(d, prop, [
        { description: "Horas de consultoria", quantityMilli: 12_500, unitPriceCents: 18_000 },
        { description: "Licença anual", quantityMilli: 1_000, unitPriceCents: 1_299_990 },
        { description: "Material", quantityMilli: 1_500, unitPriceCents: 333 },
      ], 10_000));
      expect(t).toEqual({ lines: [225_000, 1_299_990, 500], subtotalCents: 1_525_490, discountCents: 10_000, totalCents: 1_515_490 });
      const got = await as(visita, (d) => crm.getProposal(d, prop));
      expect(got?.proposal).toMatchObject({ number: 1, status: "draft", subtotal_cents: 1_525_490, total_cents: 1_515_490, issued_on: "2026-11-30", valid_until: "2026-12-15" });
      expect(got?.items.map((i) => i.line_total_cents)).toEqual([225_000, 1_299_990, 500]);
      const second = await as(gestor, (d) => crm.createProposal(d, { accountId: acme, title: "Fase 2", validDays: 30 }));
      expect((await as(gestor, (d) => crm.getProposal(d, second)))?.proposal.number).toBe(2);
      await expect(as(gestor, (d) => crm.setProposalItems(d, prop, [{ description: "x", quantityMilli: 1000, unitPriceCents: 100 }], 101))).rejects.toThrow(/desconto/);
    });

    it("cliente não forja totais nem itens; oportunidade de outro cliente é recusada", async () => {
      await expect(asUser(pg, gestor.id, (tx) => tx.query("update crm_proposals set total_cents = 1 where id = $1", [prop]))).rejects.toThrow(/permission denied/);
      await expect(asUser(pg, gestor.id, (tx) => tx.query(
        "insert into crm_proposal_items (proposal_id, workspace_id, position, description, quantity_milli, unit_price_cents, line_total_cents) values ($1, $2, 9, 'x', 1000, 1, 999999)",
        [prop, empresa],
      ))).rejects.toThrow(/permission denied/);
      await expect(asUser(pg, gestor.id, (tx) => tx.query(
        "select * from public.crm_set_proposal_items($1, $2, 0)", [prop, JSON.stringify([{ description: "x", quantityMilli: "1; drop", unitPriceCents: 1 }])],
      ))).rejects.toThrow(/inválido/);
      const outroCliente = await as(gestor, (d) => crm.createAccount(d, { name: "Beta" }));
      await expect(as(gestor, (d) => crm.createProposal(d, { accountId: outroCliente, opportunityId: opp, title: "x" }))).rejects.toThrow(/Oportunidade inválida/);
    });

    it("status: rascunho → enviada → aceita; itens travados após envio; transição inválida recusada", async () => {
      const empty = await as(gestor, (d) => crm.createProposal(d, { accountId: acme, title: "Vazia" }));
      await expect(as(gestor, (d) => crm.setProposalStatus(d, empty, "sent"))).rejects.toThrow(/ao menos um item/);
      await expect(as(gestor, (d) => crm.setProposalStatus(d, prop, "accepted"))).rejects.toThrow(/não permitida/);
      await as(gestor, (d) => crm.setProposalStatus(d, prop, "sent"));
      await expect(as(gestor, (d) => crm.setProposalItems(d, prop, [{ description: "x", quantityMilli: 1000, unitPriceCents: 1 }]))).rejects.toThrow(/rascunho/);
      await expect(as(gestor, (d) => crm.updateProposal(d, prop, { title: "y", validUntil: "2026-12-31" }))).rejects.toThrow(/rascunho/);
      await as(gestor, (d) => crm.setProposalStatus(d, prop, "accepted"));
      await expect(asUser(pg, gestor.id, (tx) => tx.query("update crm_proposals set status = 'draft' where id = $1", [prop]))).rejects.toThrow(/não permitida/);
      const [audit] = (await pg.query<{ n: number }>("select count(*)::int as n from audit_logs where resource_id = $1 and action like 'crm.proposal.%'", [prop])).rows;
      expect(audit.n).toBe(2);
      await expect(as(gestor, (d) => crm.deleteProposal(d, prop))).rejects.toThrow(/rascunho/);
    });

    it("enviada com validade vencida aparece como expirada", async () => {
      const p = await as(gestor, (d) => crm.createProposal(d, { accountId: acme, title: "Curta", validDays: 0 }));
      await as(gestor, (d) => crm.setProposalItems(d, p, [{ description: "x", quantityMilli: 1000, unitPriceCents: 100 }]));
      await as(gestor, (d) => crm.setProposalStatus(d, p, "sent"));
      const later = await db.asUser(gestor.id, (q) => crm.listProposals({ q, ctx: { ...ctxFor(gestor), now: new Date("2026-12-05T15:00:00Z") } }, { accountId: acme }));
      expect(later.find((x) => x.id === p)).toMatchObject({ status: "sent", effective_status: "expired" });
    });
  });

  describe("permissões e isolamento", () => {
    it("visualizador lê o CRM mas não escreve", async () => {
      expect((await as(visita, (d) => crm.listAccounts(d))).length).toBeGreaterThan(0);
      expect((await as(visita, (d) => crm.pipeline(d))).columns.length).toBe(6);
      await expect(as(visita, (d) => crm.createAccount(d, { name: "V" }))).rejects.toThrow(/Sem permissão/);
      await expect(as(visita, (d) => crm.moveOpportunity(d, opp, stage["Novo"]))).rejects.toThrow(/Sem permissão/);
      await expect(asUser(pg, visita.id, (tx) => tx.query("insert into crm_accounts (workspace_id, name) values ($1, 'V')", [empresa]))).rejects.toThrow(/row-level security/);
      const upd = await asUser(pg, visita.id, (tx) => tx.query("update crm_opportunities set stage_id = $2 where id = $1 returning id", [opp, stage["Novo"]]));
      expect(upd.rows).toEqual([]);
    });

    it("colaborador lê (padrão do papel) e só escreve com permissão individual", async () => {
      await expect(as(colab, (d) => crm.createAccount(d, { name: "C" }))).rejects.toThrow(/Sem permissão/);
      await db.asUser(dono.id, (q) => setMemberPermissions(q, empresa, colab.id, { crm: { write: true } }));
      await as(colab, (d) => crm.createAccount(d, { name: "Lead do colaborador" }));
      await expect(as(colab, (d) => crm.archiveAccount(d, acme))).rejects.toThrow(/excluir/);
      await db.asUser(dono.id, (q) => setMemberPermissions(q, empresa, colab.id, { crm: { read: false } }));
      expect(await as(colab, (d) => crm.listAccounts(d))).toEqual([]);
      expect(await as(colab, (d) => crm.listStages(d))).toEqual([]);
      await db.asUser(dono.id, (q) => setMemberPermissions(q, empresa, colab.id, {}));
    });

    it("membro de outro workspace não vê nada nem escreve", async () => {
      expect(await as(fora, (d) => crm.listAccounts(d))).toEqual([]);
      expect(await as(fora, (d) => crm.listOpportunities(d))).toEqual([]);
      expect(await as(fora, (d) => crm.listProposals(d))).toEqual([]);
      expect(await as(fora, (d) => crm.getAccount(d, acme))).toBeNull();
      await expect(as(fora, (d) => crm.createAccount(d, { name: "Intruso" }))).rejects.toThrow(/Sem permissão/);
      for (const t of ["crm_stages", "crm_accounts", "crm_opportunities", "crm_opportunity_events", "crm_proposals", "crm_proposal_items"]) {
        expect((await asUser(pg, fora.id, (tx) => tx.query(`select 1 from ${t} where workspace_id = $1`, [empresa]))).rows).toEqual([]);
      }
      await expect(asUser(pg, fora.id, (tx) => tx.query("insert into crm_accounts (workspace_id, name) values ($1, 'x')", [empresa]))).rejects.toThrow(/row-level security/);
      const [p] = (await pg.query<{ id: string }>("select id from crm_proposals where workspace_id = $1 and status = 'draft' limit 1", [empresa])).rows;
      await expect(asUser(pg, fora.id, (tx) => tx.query("select * from public.crm_set_proposal_items($1, '[]', 0)", [p.id]))).rejects.toThrow(/não encontrada/);
      // E o dono da empresa também não vê o CRM da outra.
      expect((await asUser(pg, dono.id, (tx) => tx.query("select 1 from crm_stages where workspace_id = $1", [outra]))).rows).toEqual([]);
    });

    it("anônimo não acessa", async () => {
      await expect(asAnon(pg, (tx) => tx.query("select 1 from crm_accounts"))).rejects.toThrow(/permission denied/);
    });

    it("exclusão: só com crm.delete (gestor)", async () => {
      await as(gestor, (d) => crm.deleteOpportunity(d, opp));
      expect((await as(gestor, (d) => crm.listOpportunities(d))).some((o) => o.id === opp)).toBe(false);
      await as(gestor, (d) => crm.archiveAccount(d, acme));
      expect(await as(gestor, (d) => crm.listAccounts(d, { search: "ACME" }))).toEqual([]);
    });
  });
});
