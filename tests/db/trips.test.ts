import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import {
  addChecklistItem, addItineraryItem, addParticipant, createTrip, deleteTrip, getTrip, linkableTransactions, linkExpense, listChecklist,
  listItinerary, listParticipants, listTripExpenses, listTrips, removeBudgetLine, removeChecklistItem, removeItineraryItem, removeParticipant,
  setBudgetLine, setChecklistChecked, tripBudget, tripPermissions, unlinkExpense, updateItineraryItem, updateTrip,
} from "@/server/services/trips";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
type U = { id: string; personalWorkspaceId: string };
let ana: U; // dona do workspace
let bruno: U; // membro participante
let carla: U; // membro não participante
let vera: U; // visualizadora
let estranho: U;
let ws: string;
const NOW = new Date("2027-01-10T12:00:00Z");
const ctx = (u: U, w: string): ActorContext => ({ userId: u.id, workspaceId: w, timezone: "America/Sao_Paulo", now: NOW, channel: "dashboard" });
const as = <T>(u: U, w: string, fn: (d: { q: Queryable; ctx: ActorContext }) => Promise<T>) => db.asUser(u.id, (q) => fn({ q, ctx: ctx(u, w) }));

async function tx(u: U, w: string, description: string, cents: number, opts: { visibility?: string; kind?: string; on?: string } = {}) {
  return as(u, w, async ({ q }) => (await q.query<{ id: string }>(
    "insert into transactions (workspace_id, owner_id, visibility, kind, description, amount_cents, occurred_on) values ($1, $2, $3, $4, $5, $6, $7) returning id",
    [w, u.id, opts.visibility ?? "private", opts.kind ?? "expense", description, cents, opts.on ?? "2027-02-01"],
  ))[0].id);
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@viagem.test");
  bruno = await createUser(pg, "bruno@viagem.test");
  carla = await createUser(pg, "carla@viagem.test");
  vera = await createUser(pg, "vera@viagem.test");
  estranho = await createUser(pg, "estranho@fora.test");
  ws = await asUser(pg, ana.id, async (t) => (await t.query<{ id: string }>("select public.create_workspace('Família', 'family') as id")).rows[0].id);
  for (const [u, role] of [[bruno, "member"], [carla, "member"], [vera, "viewer"]] as const) {
    const email = `${u === bruno ? "bruno" : u === carla ? "carla" : "vera"}@viagem.test`;
    const inv = await db.asUser(ana.id, (q) => createInvitation(q, { workspaceId: ws, invitedBy: ana.id, email, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
});

describe("viagens: CRUD e validação (TRV-01)", () => {
  it("cria, lê, edita e valida datas", async () => {
    const id = await as(ana, ws, (d) => createTrip(d, { name: " Férias  em Lisboa ", destination: "Lisboa, Portugal", startsOn: "2027-02-10", endsOn: "2027-02-14" }));
    expect(await as(ana, ws, (d) => getTrip(d, id))).toMatchObject({ name: "Férias em Lisboa", starts_on: "2027-02-10", ends_on: "2027-02-14", visibility: "workspace", participant_count: 0 });
    await as(ana, ws, (d) => updateTrip(d, id, { name: "Lisboa", destination: "Lisboa", startsOn: "2027-02-10", endsOn: "2027-02-15", notes: "Levar casaco" }));
    expect(await as(ana, ws, (d) => getTrip(d, id))).toMatchObject({ name: "Lisboa", ends_on: "2027-02-15", notes: "Levar casaco" });
    await expect(as(ana, ws, (d) => createTrip(d, { name: "X", destination: "Y", startsOn: "2027-03-10", endsOn: "2027-03-01" }))).rejects.toThrow(/volta/);
    await expect(as(ana, ws, (d) => createTrip(d, { name: "X", destination: "Y", startsOn: "2027-02-30", endsOn: "2027-03-01" }))).rejects.toThrow(/datas válidas/);
    await expect(as(ana, ws, (d) => createTrip(d, { name: "", destination: "Y", startsOn: "2027-03-01", endsOn: "2027-03-01" }))).rejects.toThrow(/Nome/);
    await expect(as(ana, ws, (d) => createTrip(d, { name: "Longa", destination: "Y", startsOn: "2027-01-01", endsOn: "2028-06-01" }))).rejects.toThrow(/Datas inválidas/);
    expect(await as(ana, ws, (d) => deleteTrip(d, id))).toBe(true);
    expect(await as(ana, ws, (d) => getTrip(d, id))).toBeNull();
  });

  it("ordem: próximas primeiro, passadas depois", async () => {
    const w = ana.personalWorkspaceId;
    await as(ana, w, (d) => createTrip(d, { name: "Passada", destination: "A", startsOn: "2026-07-01", endsOn: "2026-07-05" }));
    await as(ana, w, (d) => createTrip(d, { name: "Distante", destination: "B", startsOn: "2027-12-01", endsOn: "2027-12-05" }));
    await as(ana, w, (d) => createTrip(d, { name: "Em andamento", destination: "C", startsOn: "2027-01-08", endsOn: "2027-01-12" }));
    expect((await as(ana, w, (d) => listTrips(d))).map((t) => t.name)).toEqual(["Em andamento", "Distante", "Passada"]);
  });
});

describe("isolamento e participantes", () => {
  let privada: string;
  let compartilhada: string;

  beforeAll(async () => {
    privada = await as(ana, ws, (d) => createTrip(d, { name: "Aniversário surpresa", destination: "Gramado", startsOn: "2027-03-01", endsOn: "2027-03-03", visibility: "private" }));
    compartilhada = await as(ana, ws, (d) => createTrip(d, { name: "Praia", destination: "Ubatuba", startsOn: "2027-02-01", endsOn: "2027-02-03" }));
  });

  it("privada sem participantes: só a dona vê; estranho não vê nada", async () => {
    expect((await as(carla, ws, (d) => listTrips(d))).map((t) => t.name)).toEqual(["Praia"]);
    expect(await as(carla, ws, (d) => getTrip(d, privada))).toBeNull();
    expect(await as(estranho, ws, (d) => listTrips(d))).toEqual([]);
    expect(await as(estranho, ws, (d) => listItinerary(d, compartilhada))).toEqual([]);
    await expect(as(estranho, ws, (d) => createTrip(d, { name: "X", destination: "Y", startsOn: "2027-01-01", endsOn: "2027-01-02" }))).rejects.toThrow(/Sem permissão/);
  });

  it("participante passa a ver a privada e edita conteúdo, mas não os dados da viagem nem participantes", async () => {
    await as(ana, ws, (d) => addParticipant(d, privada, bruno.id));
    expect((await as(bruno, ws, (d) => listTrips(d))).map((t) => t.name).sort()).toEqual(["Aniversário surpresa", "Praia"]);
    expect((await as(bruno, ws, (d) => listParticipants(d, privada))).map((p) => p.name)).toEqual(["bruno"]);
    expect(await as(bruno, ws, (d) => tripPermissions(d, privada))).toEqual({ canEdit: true, canManage: false });
    await as(bruno, ws, (d) => addItineraryItem(d, privada, { day: "2027-03-01", title: "Check-in" }));
    await expect(as(bruno, ws, (d) => updateTrip(d, privada, { name: "Hack", destination: "X", startsOn: "2027-03-01", endsOn: "2027-03-03" }))).rejects.toThrow(/não encontrada/);
    expect(await as(bruno, ws, (d) => deleteTrip(d, privada))).toBe(false);
    await expect(as(bruno, ws, (d) => addParticipant(d, privada, carla.id))).rejects.toThrow(/Só quem criou/);
    // Ainda invisível para quem não participa.
    expect(await as(carla, ws, (d) => listItinerary(d, privada))).toEqual([]);
  });

  it("participante precisa ser membro; dona não se adiciona; participante pode sair", async () => {
    await expect(as(ana, ws, (d) => addParticipant(d, privada, estranho.id))).rejects.toThrow(/não é membro/);
    await expect(as(ana, ws, (d) => addParticipant(d, privada, ana.id))).rejects.toThrow(/já participa/);
    await expect(as(ana, ws, (d) => addParticipant(d, privada, bruno.id))).rejects.toThrow(/já participa da viagem/);
    await as(ana, ws, (d) => addParticipant(d, privada, carla.id));
    expect(await as(carla, ws, (d) => removeParticipant(d, privada, carla.id))).toBe(true);
    expect(await as(carla, ws, (d) => getTrip(d, privada))).toBeNull();
  });

  it("compartilhada: membro não participante lê mas não edita; visualizadora só lê; admin/dona edita", async () => {
    expect(await as(carla, ws, (d) => tripPermissions(d, compartilhada))).toEqual({ canEdit: false, canManage: false });
    await expect(as(carla, ws, (d) => addItineraryItem(d, compartilhada, { day: "2027-02-01", title: "Praia" }))).rejects.toThrow(/Sem permissão/);
    await as(ana, ws, (d) => addParticipant(d, compartilhada, vera.id));
    expect(await as(vera, ws, (d) => tripPermissions(d, compartilhada))).toEqual({ canEdit: false, canManage: false });
    await expect(as(vera, ws, (d) => addChecklistItem(d, compartilhada, { label: "Protetor" }))).rejects.toThrow(/Sem permissão/);
    expect(await as(ana, ws, (d) => tripPermissions(d, compartilhada))).toEqual({ canEdit: true, canManage: true });
  });

  it("item não pode ser gravado em viagem de outro workspace", async () => {
    const outra = await as(estranho, estranho.personalWorkspaceId, (d) => createTrip(d, { name: "Minha", destination: "Z", startsOn: "2027-01-01", endsOn: "2027-01-02" }));
    await expect(asUser(pg, ana.id, (t) => t.query(
      "insert into trip_itinerary_items (trip_id, workspace_id, created_by, day, title) values ($1, $2, $3, '2027-01-01', 'x')", [outra, ws, ana.id],
    ))).rejects.toThrow();
    await expect(asUser(pg, estranho.id, (t) => t.query(
      "insert into trip_itinerary_items (trip_id, workspace_id, created_by, day, title) values ($1, $2, $3, '2027-03-01', 'x')", [privada, ws, estranho.id],
    ))).rejects.toThrow();
  });
});

describe("roteiro e checklist (CRUD)", () => {
  let trip: string;
  beforeAll(async () => {
    trip = await as(ana, ws, (d) => createTrip(d, { name: "Serra", destination: "Campos do Jordão", startsOn: "2027-05-01", endsOn: "2027-05-03" }));
    await as(ana, ws, (d) => addParticipant(d, trip, bruno.id));
  });

  it("roteiro: cria ordenado por dia/horário, edita, valida período e horário, remove", async () => {
    const a = await as(ana, ws, (d) => addItineraryItem(d, trip, { day: "2027-05-02", startsAt: "14:30", title: "Teleférico", place: "Morro do Elefante" }));
    await as(bruno, ws, (d) => addItineraryItem(d, trip, { day: "2027-05-02", startsAt: "09:00", title: "Café da manhã" }));
    await as(ana, ws, (d) => addItineraryItem(d, trip, { day: "2027-05-01", title: "Chegada", notes: "Pegar a chave na portaria" }));
    expect((await as(bruno, ws, (d) => listItinerary(d, trip))).map((i) => [i.day, i.starts_at, i.title])).toEqual([
      ["2027-05-01", null, "Chegada"], ["2027-05-02", "09:00", "Café da manhã"], ["2027-05-02", "14:30", "Teleférico"],
    ]);
    await as(bruno, ws, (d) => updateItineraryItem(d, a, { day: "2027-05-03", startsAt: "10:00", title: "Teleférico", place: "Morro do Elefante" }));
    expect((await as(ana, ws, (d) => listItinerary(d, trip))).at(-1)).toMatchObject({ day: "2027-05-03", starts_at: "10:00" });
    await expect(as(ana, ws, (d) => addItineraryItem(d, trip, { day: "2027-05-09", title: "Fora" }))).rejects.toThrow(/entre as datas/);
    await expect(as(ana, ws, (d) => addItineraryItem(d, trip, { day: "2027-05-01", startsAt: "25:00", title: "X" }))).rejects.toThrow(/HH:MM/);
    await expect(as(ana, ws, (d) => updateTrip(d, trip, { name: "Serra", destination: "Campos", startsOn: "2027-05-01", endsOn: "2027-05-02" }))).rejects.toThrow(/fora das novas datas/);
    expect(await as(carla, ws, (d) => removeItineraryItem(d, a))).toBe(false);
    expect(await as(bruno, ws, (d) => removeItineraryItem(d, a))).toBe(true);
    expect(await as(ana, ws, (d) => listItinerary(d, trip))).toHaveLength(2);
  });

  it("checklist: seções, marcar/desmarcar com autor, documento vinculado sob RLS, remover", async () => {
    const docShared = await as(ana, ws, async ({ q }) => (await q.query<{ id: string }>(
      "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, visibility, kind) values ($1, $2, $3, 'reserva.pdf', 'application/pdf', 10, 'workspace', 'other') returning id",
      [ws, ana.id, `${ws}/${ana.id}/r-reserva.pdf`],
    ))[0].id);
    const docPriv = await as(carla, ws, async ({ q }) => (await q.query<{ id: string }>(
      "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind) values ($1, $2, $3, 'rg-carla.pdf', 'application/pdf', 10, 'id') returning id",
      [ws, carla.id, `${ws}/${carla.id}/r-rg.pdf`],
    ))[0].id);
    const docOutro = await as(estranho, estranho.personalWorkspaceId, async ({ q }) => (await q.query<{ id: string }>(
      "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes) values ($1, $2, $3, 'x.pdf', 'application/pdf', 10) returning id",
      [estranho.personalWorkspaceId, estranho.id, `${estranho.personalWorkspaceId}/${estranho.id}/x.pdf`],
    ))[0].id);

    const item = await as(bruno, ws, (d) => addChecklistItem(d, trip, { label: "Reserva do hotel", section: "documents", documentId: docShared }));
    await as(ana, ws, (d) => addChecklistItem(d, trip, { label: "Casaco", section: "luggage" }));
    await expect(as(bruno, ws, (d) => addChecklistItem(d, trip, { label: "RG da Carla", section: "documents", documentId: docPriv }))).rejects.toThrow(/Documento indisponível/);
    await expect(as(ana, ws, (d) => addChecklistItem(d, trip, { label: "X", documentId: docOutro }))).rejects.toThrow(/Documento indisponível/);
    await expect(as(ana, ws, (d) => addChecklistItem(d, trip, { label: "X", section: "mala" }))).rejects.toThrow(/Seção/);

    await as(bruno, ws, (d) => setChecklistChecked(d, item, true));
    let list = await as(ana, ws, (d) => listChecklist(d, trip));
    expect(list.find((i) => i.id === item)).toMatchObject({ document_name: "reserva.pdf", checked_by_name: "bruno", section: "documents" });
    await as(ana, ws, (d) => setChecklistChecked(d, item, false));
    list = await as(ana, ws, (d) => listChecklist(d, trip));
    expect(list.find((i) => i.id === item)).toMatchObject({ checked_at: null, checked_by_name: null });
    await expect(as(carla, ws, (d) => setChecklistChecked(d, item, true))).rejects.toThrow(/não encontrado/);
    expect(await as(bruno, ws, (d) => removeChecklistItem(d, item))).toBe(true);
    expect((await as(ana, ws, (d) => listChecklist(d, trip))).map((i) => i.label)).toEqual(["Casaco"]);
  });
});

describe("orçamento planejado x gasto real", () => {
  let trip: string;
  beforeAll(async () => {
    trip = await as(ana, ws, (d) => createTrip(d, { name: "Nordeste", destination: "Recife", startsOn: "2027-02-01", endsOn: "2027-02-07" }));
    await as(ana, ws, (d) => addParticipant(d, trip, bruno.id));
  });

  it("planeja por categoria (upsert) e soma gastos vinculados em centavos", async () => {
    await as(ana, ws, (d) => setBudgetLine(d, trip, "lodging", 200_000));
    await as(bruno, ws, (d) => setBudgetLine(d, trip, "food", 50_000));
    await as(ana, ws, (d) => setBudgetLine(d, trip, "food", 60_000));
    await expect(as(ana, ws, (d) => setBudgetLine(d, trip, "hotel", 1))).rejects.toThrow(/Categoria/);
    await expect(as(ana, ws, (d) => setBudgetLine(d, trip, "food", 10.5))).rejects.toThrow(/Valor/);
    await expect(as(carla, ws, (d) => setBudgetLine(d, trip, "food", 1))).rejects.toThrow(/Sem permissão/);

    const hotel = await tx(ana, ws, "Hotel Boa Viagem", 180_050);
    const jantar = await tx(bruno, ws, "Jantar", 25_990);
    const estorno = await tx(bruno, ws, "Estorno jantar", 5_000, { kind: "refund" });
    await as(ana, ws, (d) => linkExpense(d, trip, hotel, "lodging"));
    await as(bruno, ws, (d) => linkExpense(d, trip, jantar, "food"));
    await as(bruno, ws, (d) => linkExpense(d, trip, estorno, "food"));

    const b = await as(ana, ws, (d) => tripBudget(d, trip));
    expect(b.lines.map((l) => [l.category, l.plannedCents, l.spentCents, l.remainingCents, l.status])).toEqual([
      ["lodging", 200_000, 180_050, 19_950, "warning"],
      ["food", 60_000, 20_990, 39_010, "ok"],
    ]);
    expect(b).toMatchObject({ plannedCents: 260_000, spentCents: 201_040, remainingCents: 58_960 });
    // Mesmo total para quem vê a viagem; descrição de lançamento privado alheio não vaza.
    expect((await as(carla, ws, (d) => tripBudget(d, trip))).spentCents).toBe(201_040);
    const seenByCarla = await as(carla, ws, (d) => listTripExpenses(d, trip));
    expect(seenByCarla).toHaveLength(3);
    expect(seenByCarla.every((e) => e.description === null)).toBe(true);
    const seenByAna = await as(ana, ws, (d) => listTripExpenses(d, trip));
    expect(seenByAna.map((e) => e.description)).toContain("Hotel Boa Viagem");
    expect(seenByAna.find((e) => e.description === "Hotel Boa Viagem")?.amount_cents).toBe(180_050);
    // Estranho não vê nada.
    expect((await as(estranho, ws, (d) => tripBudget(d, trip))).lines).toEqual([]);
    expect(await as(estranho, ws, (d) => listTripExpenses(d, trip))).toEqual([]);

    expect(await as(ana, ws, (d) => removeBudgetLine(d, trip, "food"))).toBe(true);
    expect((await as(ana, ws, (d) => tripBudget(d, trip))).lines.find((l) => l.category === "food")).toMatchObject({ plannedCents: 0, status: "unplanned" });
  });

  it("vínculo: não duplica, só lançamento que eu edito, só despesa, mesmo workspace; excluir lançamento sai do real", async () => {
    const taxi = await tx(bruno, ws, "Táxi aeroporto", 8_000);
    await as(bruno, ws, (d) => linkExpense(d, trip, taxi, "transport"));
    const other = await as(ana, ws, (d) => createTrip(d, { name: "Outra", destination: "X", startsOn: "2027-02-01", endsOn: "2027-02-02" }));
    await expect(as(ana, ws, (d) => linkExpense(d, other, taxi, "transport"))).rejects.toThrow();
    await expect(as(bruno, ws, (d) => linkExpense(d, trip, taxi, "transport"))).rejects.toThrow(/já está vinculado/);
    const salarioCarla = await tx(carla, ws, "Mercado da Carla", 3_000, { visibility: "workspace" });
    await expect(as(bruno, ws, (d) => linkExpense(d, trip, salarioCarla, "food"))).rejects.toThrow(/Sem permissão/);
    const receita = await tx(ana, ws, "Reembolso empresa", 10_000, { kind: "income" });
    await expect(as(ana, ws, (d) => linkExpense(d, trip, receita, "other"))).rejects.toThrow(/Lançamento indisponível/);
    const fora = await tx(estranho, estranho.personalWorkspaceId, "Fora", 1_000);
    await expect(as(ana, ws, (d) => linkExpense(d, trip, fora, "other"))).rejects.toThrow();
    await expect(as(carla, ws, (d) => linkExpense(d, trip, salarioCarla, "food"))).rejects.toThrow(/Sem permissão/);

    const before = (await as(ana, ws, (d) => tripBudget(d, trip))).spentCents;
    await as(bruno, ws, ({ q }) => q.query("update transactions set deleted_at = now() where id = $1", [taxi]));
    expect((await as(ana, ws, (d) => tripBudget(d, trip))).spentCents).toBe(before - 8_000);

    const cand = await as(bruno, ws, (d) => linkableTransactions(d, { starts_on: "2027-02-01", ends_on: "2027-02-07" }));
    expect(cand.map((c) => c.description)).not.toContain("Jantar");
    const link = (await as(bruno, ws, (d) => listTripExpenses(d, trip))).find((e) => e.description === "Jantar")!;
    expect(await as(carla, ws, (d) => unlinkExpense(d, link.id))).toBe(false);
    expect(await as(bruno, ws, (d) => unlinkExpense(d, link.id))).toBe(true);
    expect((await as(bruno, ws, (d) => linkableTransactions(d, { starts_on: "2027-02-01", ends_on: "2027-02-07" }))).map((c) => c.description)).toContain("Jantar");
  });

  it("excluir a viagem remove vínculos, nunca lançamentos", async () => {
    const t = await as(ana, ws, (d) => createTrip(d, { name: "Curta", destination: "Santos", startsOn: "2027-02-01", endsOn: "2027-02-01" }));
    const pedagio = await tx(ana, ws, "Pedágio", 2_350);
    await as(ana, ws, (d) => linkExpense(d, t, pedagio, "transport"));
    await as(ana, ws, (d) => addItineraryItem(d, t, { day: "2027-02-01", title: "Ida" }));
    expect(await as(ana, ws, (d) => deleteTrip(d, t))).toBe(true);
    const [row] = await as(ana, ws, ({ q }) => q.query<{ n: number }>("select count(*)::int as n from transactions where id = $1 and deleted_at is null", [pedagio]));
    expect(row.n).toBe(1);
    const [links] = await db.asService((q) => q.query<{ n: number }>("select count(*)::int as n from trip_expenses where trip_id = $1", [t]));
    expect(links.n).toBe(0);
  });
});
