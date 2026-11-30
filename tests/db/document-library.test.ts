import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database, Queryable } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { createDocumentHandlers, DOCUMENT_EXPIRY_JOB } from "@/server/jobs/document-handlers";
import { runJobs, enqueue } from "@/server/jobs/queue";
import { acceptInvitation, createInvitation } from "@/server/services/members";
import {
  createFolder, deleteFolder, describeExpiry, escapeLike, expiryState, expirySummary, folderTree, generateExpiryAlerts, listFolders,
  listLibrary, moveDocument, searchDocuments, semanticSearchStatus, updateDocumentMeta, updateFolder,
} from "@/server/services/document-library";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
type U = { id: string; personalWorkspaceId: string };
let ana: U;
let beto: U;
let visita: U;
let estranho: U;
let casa: string;
const NOW = new Date("2026-12-01T15:00:00Z"); // 12:00 em São Paulo
const ctx = (u: U, ws: string, now = NOW): ActorContext => ({ userId: u.id, workspaceId: ws, timezone: "America/Sao_Paulo", now, channel: "dashboard" });
const as = <T>(u: U, ws: string, fn: (d: { q: Queryable; ctx: ActorContext }) => Promise<T>) => db.asUser(u.id, (q) => fn({ q, ctx: ctx(u, ws) }));

let n = 0;
async function insertDoc(u: U, ws: string, fileName: string, extra: { visibility?: string; kind?: string; text?: string; expiresOn?: string; alert?: number | null; title?: string } = {}) {
  n++;
  return as(u, ws, async ({ q }) => {
    const [row] = await q.query<{ id: string }>(
      `insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, visibility, kind, extracted_text, expires_on, alert_days_before, title)
       values ($1, $2, $3, $4, 'application/pdf', 1000, $5, $6, $7, $8, $9, $10) returning id`,
      [ws, u.id, `${ws}/${u.id}/${n}-${fileName}`, fileName, extra.visibility ?? "private", extra.kind ?? "other", extra.text ?? null,
        extra.expiresOn ?? null, extra.alert === undefined ? 30 : extra.alert, extra.title ?? null],
    );
    return row.id;
  });
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  ana = await createUser(pg, "ana@casa.test");
  beto = await createUser(pg, "beto@casa.test");
  visita = await createUser(pg, "visita@casa.test");
  estranho = await createUser(pg, "estranho@fora.test");
  casa = await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Casa', 'family') as id")).rows[0].id);
  for (const [u, email, role] of [[beto, "beto@casa.test", "member"], [visita, "visita@casa.test", "viewer"]] as const) {
    const inv = await db.asUser(ana.id, (q) => createInvitation(q, { workspaceId: casa, invitedBy: ana.id, email, role }));
    await db.asUser(u.id, (q) => acceptInvitation(q, inv.token));
  }
});

describe("vencimento (funções puras)", () => {
  it("estado e texto", () => {
    expect(expiryState(null, 30, "2026-12-01")).toEqual({ state: "none", daysLeft: null });
    expect(expiryState("2026-12-31", 30, "2026-12-01")).toEqual({ state: "expiring", daysLeft: 30 });
    expect(expiryState("2027-01-01", 30, "2026-12-01")).toEqual({ state: "ok", daysLeft: 31 });
    expect(expiryState("2026-11-30", 30, "2026-12-01")).toEqual({ state: "expired", daysLeft: -1 });
    expect(expiryState("2026-12-01", 0, "2026-12-01")).toEqual({ state: "expiring", daysLeft: 0 });
    expect([0, 1, 5, -1, -3].map(describeExpiry)).toEqual(["vence hoje", "vence amanhã", "vence em 5 dias", "venceu ontem", "venceu há 3 dias"]);
  });

  it("árvore de pastas: pai antes dos filhos; pai invisível vira raiz", () => {
    const t = folderTree([
      { id: "c", parent_id: "b", name: "C" }, { id: "a", parent_id: null, name: "A" }, { id: "b", parent_id: "a", name: "B" }, { id: "x", parent_id: "oculto", name: "X" },
    ]);
    expect(t.map((f) => [f.id, f.depth])).toEqual([["a", 0], ["b", 1], ["c", 2], ["x", 0]]);
  });

  it("escape de curingas do LIKE", () => {
    expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });
});

describe("pastas (DOC-02)", () => {
  let compartilhada: string;
  let privada: string;

  it("cria pasta compartilhada e subpasta; nome duplicado no mesmo nível é recusado (sem acento/caixa)", async () => {
    compartilhada = await as(ana, casa, (d) => createFolder(d, { name: "Casa e Contas", visibility: "workspace" }));
    const sub = await as(ana, casa, (d) => createFolder(d, { name: "Seguros", parentId: compartilhada, visibility: "workspace" }));
    expect(sub).toBeTruthy();
    await expect(as(ana, casa, (d) => createFolder(d, { name: "  casa e  CONTAS ", visibility: "workspace" }))).rejects.toThrow(/Já existe/);
    const tree = folderTree(await as(beto, casa, (d) => listFolders(d)));
    expect(tree.map((f) => [f.name, f.depth])).toEqual([["Casa e Contas", 0], ["Seguros", 1]]);
  });

  it("pasta privada: invisível para outro membro, estranho e visualizador; não aceita documento alheio", async () => {
    privada = await as(beto, casa, (d) => createFolder(d, { name: "Pessoal do Beto" }));
    expect((await as(ana, casa, (d) => listFolders(d))).map((f) => f.name)).not.toContain("Pessoal do Beto");
    expect(await as(estranho, casa, (d) => listFolders(d))).toEqual([]);
    expect((await as(visita, casa, (d) => listFolders(d))).map((f) => f.name)).not.toContain("Pessoal do Beto");
    const docAna = await insertDoc(ana, casa, "contrato-aluguel.pdf", { visibility: "workspace", kind: "contract" });
    await expect(as(ana, casa, (d) => moveDocument(d, docAna, privada))).rejects.toThrow(/indisponível/);
    // Mesmo sendo dono de uma pasta privada, não guarda documento de outra pessoa.
    const minhaPrivada = await as(ana, casa, (d) => createFolder(d, { name: "Só minha" }));
    const docBeto = await insertDoc(beto, casa, "holerite.pdf", { visibility: "workspace" });
    await expect(as(ana, casa, (d) => moveDocument(d, docBeto, minhaPrivada))).rejects.toThrow();
  });

  it("subpasta compartilhada dentro de privada, ciclo e outro workspace são recusados", async () => {
    await expect(as(beto, casa, (d) => createFolder(d, { name: "Família", parentId: privada, visibility: "workspace" }))).rejects.toThrow(/privada/);
    const filha = await as(ana, casa, (d) => createFolder(d, { name: "Filha", parentId: compartilhada, visibility: "workspace" }));
    await expect(as(ana, casa, (d) => updateFolder(d, compartilhada, { parentId: filha }))).rejects.toThrow(/dentro dela mesma/);
    await expect(as(ana, ana.personalWorkspaceId, (d) => createFolder(d, { name: "Fora", parentId: compartilhada }))).rejects.toThrow(/indisponível/);
    await expect(asUser(pg, ana.id, (tx) => tx.query(
      "insert into document_folders (workspace_id, owner_id, name) values ($1, $2, 'invasão')", [estranho.personalWorkspaceId, ana.id],
    ))).rejects.toThrow(/row-level security/);
  });

  it("visualizador não cria pasta; membro não exclui pasta compartilhada de outra pessoa; dono exclui sem apagar documentos", async () => {
    await expect(as(visita, casa, (d) => createFolder(d, { name: "X", visibility: "workspace" }))).rejects.toThrow(/Sem permissão/);
    expect(await as(beto, casa, (d) => deleteFolder(d, compartilhada))).toBe(false);
    const doc = await insertDoc(ana, casa, "iptu.pdf", { visibility: "workspace", kind: "tax" });
    await as(ana, casa, (d) => moveDocument(d, doc, compartilhada));
    expect((await as(ana, casa, (d) => listLibrary(d, { folderId: compartilhada }))).map((x) => x.file_name)).toEqual(["iptu.pdf"]);
    const temp = await as(ana, casa, (d) => createFolder(d, { name: "Temporária", visibility: "workspace" }));
    await as(ana, casa, (d) => moveDocument(d, doc, temp));
    expect(await as(ana, casa, (d) => deleteFolder(d, temp))).toBe(true);
    const after = await as(ana, casa, (d) => listLibrary(d, { folderId: "none" }));
    expect(after.find((x) => x.id === doc)?.folder_id).toBeNull();
  });

  it("pasta compartilhada com documento de outra pessoa não pode virar privada", async () => {
    const docBeto = await insertDoc(beto, casa, "recibo-mercado.pdf", { visibility: "workspace" });
    await as(beto, casa, (d) => moveDocument(d, docBeto, compartilhada));
    await expect(as(ana, casa, (d) => updateFolder(d, compartilhada, { visibility: "private" }))).rejects.toThrow(/não pode virar privada/);
  });
});

describe("metadados e filtros de vencimento", () => {
  it("edita tipo, título e vencimento; valida entradas; outro membro não edita privado", async () => {
    const id = await insertDoc(ana, ana.personalWorkspaceId, "cnh.pdf");
    await as(ana, ana.personalWorkspaceId, (d) => updateDocumentMeta(d, id, { kind: "driver_license", title: "CNH da Ana", expiresOn: "2026-12-20", alertDaysBefore: 45 }));
    const [doc] = (await as(ana, ana.personalWorkspaceId, (d) => listLibrary(d))).filter((x) => x.id === id);
    expect(doc).toMatchObject({ kind: "driver_license", title: "CNH da Ana", expires_on: "2026-12-20", alert_days_before: 45, expiry: { state: "expiring", daysLeft: 19 } });
    await expect(as(ana, ana.personalWorkspaceId, (d) => updateDocumentMeta(d, id, { expiresOn: "2026-02-30" }))).rejects.toThrow(/inválida/);
    await expect(as(ana, ana.personalWorkspaceId, (d) => updateDocumentMeta(d, id, { kind: "hack" }))).rejects.toThrow(/inválido/);
    await expect(as(ana, ana.personalWorkspaceId, (d) => updateDocumentMeta(d, id, { alertDaysBefore: 400 }))).rejects.toThrow(/365/);
    const priv = await insertDoc(beto, casa, "exame.pdf", { kind: "health" });
    await expect(as(ana, casa, (d) => updateDocumentMeta(d, priv, { title: "x" }))).rejects.toThrow(/não encontrado/);
    await expect(as(estranho, ana.personalWorkspaceId, (d) => updateDocumentMeta(d, id, { title: "x" }))).rejects.toThrow(/não encontrado/);
  });

  it("filtros vencendo / vencidos e resumo", async () => {
    const ws = beto.personalWorkspaceId;
    await insertDoc(beto, ws, "seguro-carro.pdf", { kind: "insurance", expiresOn: "2026-12-10", alert: 15 });
    await insertDoc(beto, ws, "garantia-tv.pdf", { kind: "warranty", expiresOn: "2027-03-01", alert: 30 });
    await insertDoc(beto, ws, "boleto-luz.pdf", { kind: "invoice", expiresOn: "2026-11-25" });
    await insertDoc(beto, ws, "sem-data.pdf");
    const names = async (filter: "expiring" | "expired" | "with_expiry") => (await as(beto, ws, (d) => listLibrary(d, { filter }))).map((x) => x.file_name);
    expect(await names("expiring")).toEqual(["seguro-carro.pdf"]);
    expect(await names("expired")).toEqual(["boleto-luz.pdf"]);
    expect(await names("with_expiry")).toEqual(["boleto-luz.pdf", "seguro-carro.pdf", "garantia-tv.pdf"]);
    expect(await as(beto, ws, (d) => expirySummary(d))).toEqual({ expiring: 1, expired: 1 });
  });
});

describe("busca textual sob RLS", () => {
  let ws: string;
  beforeAll(async () => {
    ws = (await asUser(pg, ana.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Busca', 'family') as id")).rows[0].id));
    const inv = await db.asUser(ana.id, (q) => createInvitation(q, { workspaceId: ws, invitedBy: ana.id, email: "beto@casa.test", role: "member" }));
    await db.asUser(beto.id, (q) => acceptInvitation(q, inv.token));
    await insertDoc(ana, ws, "apolice_auto.pdf", { kind: "insurance", visibility: "workspace", title: "Apólice do carro", text: "Cobertura contra colisão e roubo. Seguradora Exemplo." });
    await insertDoc(ana, ws, "contrato-locacao.pdf", { kind: "contract", visibility: "workspace", text: "Contrato de locação residencial com reajuste anual." });
    await insertDoc(ana, ws, "desconto_100%.pdf", { visibility: "workspace" });
    await insertDoc(ana, ws, "cnh-ana.pdf", { kind: "driver_license", text: "Habilitação categoria B" }); // privado
    await insertDoc(estranho, estranho.personalWorkspaceId, "apolice-estranho.pdf", { kind: "insurance", text: "colisão" });
  });

  const titles = async (u: U, term: string) => (await as(u, ws, (d) => searchDocuments(d, term))).map((h) => h.title ?? h.file_name);

  it("full-text em português: radical e acentos indiferentes", async () => {
    expect(await titles(beto, "colisao")).toEqual(["Apólice do carro"]);
    expect(await titles(beto, "APÓLICE")).toEqual(["Apólice do carro"]);
    // "contratos" -> radical "contrat"; "de" é stopword; "locação" sem acento casa com "locação" do texto.
    expect(await titles(beto, "Contratos de LOCAÇÃO")).toEqual(["contrato-locacao.pdf"]);
    const [hit] = await as(beto, ws, (d) => searchDocuments(d, "reajuste"));
    expect(hit.matched).toBe("fulltext");
  });

  it("busca pelo tipo (rótulo) e trecho do nome com fallback ILIKE", async () => {
    expect(await titles(beto, "seguro")).toEqual(["Apólice do carro"]);
    const hits = await as(beto, ws, (d) => searchDocuments(d, "locac"));
    expect(hits.map((h) => [h.file_name, h.matched])).toEqual([["contrato-locacao.pdf", "substring"]]);
  });

  it("curingas tratados como texto literal; operadores de tsquery não quebram a consulta", async () => {
    expect(await titles(beto, "100%")).toEqual(["desconto_100%.pdf"]);
    expect(await titles(beto, "%%")).toEqual([]);
    expect(await titles(beto, "__")).toEqual([]);
    expect(await titles(beto, "a\\")).toEqual([]);
    expect(await titles(beto, "carro & !roubo | :*")).toEqual(["Apólice do carro"]);
    expect(await titles(beto, "x")).toEqual([]);
  });

  it("privado de outra pessoa, outro workspace e estranho não aparecem", async () => {
    expect(await titles(beto, "habilitação")).toEqual([]);
    expect(await titles(ana, "habilitação")).toEqual(["cnh-ana.pdf"]);
    expect(await titles(estranho, "colisão")).toEqual([]);
    expect((await as(estranho, estranho.personalWorkspaceId, (d) => searchDocuments(d, "colisão"))).map((h) => h.file_name)).toEqual(["apolice-estranho.pdf"]);
  });

  it("busca semântica: não configurada (sem fingir)", () => {
    const s = semanticSearchStatus();
    expect(s.available).toBe(false);
    if (!s.available) expect(s.reason).toMatch(/não configurada/);
  });
});

describe("alertas de vencimento (job)", () => {
  let doc: string;
  const outbox = () => db.asService((q) => q.query<{ user_id: string; kind: string; dedupe_key: string; title: string; body: string; workspace_id: string }>(
    "select user_id, kind, dedupe_key, title, body, workspace_id from notification_outbox where kind like 'document.%' order by created_at, dedupe_key",
  ));

  beforeAll(async () => {
    await pg.exec("delete from notification_outbox where kind like 'document.%'");
    await pg.exec("update documents set expires_on = null");
    doc = await insertDoc(beto, casa, "passaporte.pdf", { kind: "passport", title: "Passaporte do Beto", visibility: "workspace", expiresOn: "2026-12-20", alert: 30 });
    await insertDoc(beto, casa, "garantia-geladeira.pdf", { kind: "warranty", expiresOn: "2027-06-01", alert: 30 }); // fora da janela
    await insertDoc(beto, casa, "sem-alerta.pdf", { expiresOn: "2026-12-02", alert: null });
  });

  it("gera um único alerta por janela, mesmo com várias execuções; só para o dono", async () => {
    const r1 = await db.asService((q) => generateExpiryAlerts(q, NOW));
    const r2 = await db.asService((q) => generateExpiryAlerts(q, NOW));
    const r3 = await db.asService((q) => generateExpiryAlerts(q, new Date("2026-12-05T15:00:00Z")));
    expect(r1).toEqual({ scanned: 1, created: 1 });
    expect(r2).toEqual({ scanned: 1, created: 0 });
    expect(r3.created).toBe(0);
    const rows = await outbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: beto.id, workspace_id: casa, kind: "document.expiring", dedupe_key: `doc-expiry:${doc}:2026-12-20:upcoming`,
      title: "Documento perto do vencimento", body: "Passaporte do Beto vence em 19 dias (20/12/2026).",
    });
    // Outros membros não recebem nem leem a notificação do dono.
    const anaSees = await asUser(pg, ana.id, (tx) => tx.query("select 1 from notification_outbox where kind like 'document.%'"));
    expect(anaSees.rows).toHaveLength(0);
  });

  it("no dia do vencimento: segunda janela (uma vez); depois da carência, nada", async () => {
    expect(await db.asService((q) => generateExpiryAlerts(q, new Date("2026-12-20T13:00:00Z")))).toEqual({ scanned: 1, created: 1 });
    expect(await db.asService((q) => generateExpiryAlerts(q, new Date("2026-12-24T13:00:00Z")))).toEqual({ scanned: 1, created: 0 });
    expect(await db.asService((q) => generateExpiryAlerts(q, new Date("2026-12-28T13:00:00Z")))).toEqual({ scanned: 0, created: 0 });
    const rows = await outbox();
    expect(rows.map((r) => r.kind)).toEqual(["document.expiring", "document.expired"]);
    expect(rows[1].title).toBe("Documento vence hoje");
  });

  it("dia local do dono: 01h UTC ainda é véspera em São Paulo", async () => {
    // 20/12 01:00 UTC = 19/12 22:00 em São Paulo -> ainda janela "upcoming" (já enviada), não "due".
    await pg.exec("delete from notification_outbox where kind = 'document.expired'");
    expect(await db.asService((q) => generateExpiryAlerts(q, new Date("2026-12-20T01:00:00Z")))).toEqual({ scanned: 1, created: 0 });
  });

  it("mudar a data de vencimento gera novo aviso; documento excluído não gera", async () => {
    await as(beto, casa, (d) => updateDocumentMeta(d, doc, { expiresOn: "2026-12-15" }));
    expect((await db.asService((q) => generateExpiryAlerts(q, NOW))).created).toBe(1);
    await as(beto, casa, ({ q }) => q.query("update documents set deleted_at = now() where id = $1", [doc]));
    await pg.exec("delete from notification_outbox where kind like 'document.%'");
    expect(await db.asService((q) => generateExpiryAlerts(q, NOW))).toEqual({ scanned: 0, created: 0 });
  });

  it("handler de job roda pela fila e é idempotente", async () => {
    const d2 = await insertDoc(ana, ana.personalWorkspaceId, "ipva.pdf", { kind: "vehicle", expiresOn: "2026-12-03", alert: 5 });
    const handlers = createDocumentHandlers(db, () => NOW);
    await db.asService((q) => enqueue(q, DOCUMENT_EXPIRY_JOB, {}, { dedupeKey: "doc-expiry:2026-12-01", runAfter: NOW }));
    expect(await runJobs(db, handlers, NOW)).toMatchObject({ claimed: 1, succeeded: 1 });
    await handlers[DOCUMENT_EXPIRY_JOB]({ now: NOW.toISOString() }, { id: "manual", kind: DOCUMENT_EXPIRY_JOB, payload: {}, attempts: 1, max_attempts: 5 });
    const rows = (await outbox()).filter((r) => r.dedupe_key.includes(d2));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: ana.id, body: "ipva.pdf vence em 2 dias (03/12/2026)." });
  });
});
