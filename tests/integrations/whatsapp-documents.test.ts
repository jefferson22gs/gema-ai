import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { EvolutionProvider } from "@/server/messaging/evolution";
import { MetaCloudProvider } from "@/server/messaging/meta";
import { processInboundEvent } from "@/server/messaging/ingest";
import type { PutObject } from "@/server/services/documents";
import { createTestDb, createUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";

/** WA-06: PDF enviado no WhatsApp vira documento privado do titular; reentrega não duplica; tipo pelo conteúdo. */
const PHONE = "+5511912345678";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
const EXE = Buffer.from("MZ\x00\x00binario").toString("base64");

let pg: PGlite;
let db: Database;
let user: { id: string; personalWorkspaceId: string };
const objects = new Map<string, number>();
const put: PutObject = async (path, bytes) => { objects.set(path, bytes.byteLength); return true; };
const remove = async (path: string) => { objects.delete(path); };

function evolution() {
  const sent: string[] = [];
  const impl = (async (_url: string | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (body.text) sent.push(body.text);
    return new Response(JSON.stringify({ key: { id: "OUT" } }), { status: 201 });
  }) as typeof fetch;
  return { provider: new EvolutionProvider({ baseUrl: "https://evo.test", instanceToken: "t", instance: "gema-ai", webhookSecret: "s" }, impl), sent };
}

async function receive(p: EvolutionProvider, id: string, document: Record<string, unknown>, base64: string) {
  const raw = JSON.stringify({ event: "messages.upsert", instance: "gema-ai", data: { key: { id, remoteJid: "5511912345678@s.whatsapp.net", fromMe: false }, message: { documentMessage: document, base64 }, messageTimestamp: 1795000000 } });
  const r = await p.receive(raw, new Headers({ "x-evo-secret": "s" }));
  return r.events[0];
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  user = await createUser(pg, "doc@wa.test");
  await pg.query(
    "insert into channel_accounts (workspace_id, user_id, provider, address, status, verified_at, opted_in_at) values ($1, $2, 'evolution', $3, 'verified', now(), now())",
    [user.personalWorkspaceId, user.id, PHONE],
  );
});

describe("documento recebido pelo WhatsApp (WA-06)", () => {
  it("Evolution: PDF vira documento privado do titular, com confirmação; reentrega não duplica", async () => {
    const { provider, sent } = evolution();
    const ev = await receive(provider, "DOC-1", { mimetype: "application/pdf", fileName: "Contrato aluguel.pdf" }, PDF);
    expect(ev).toMatchObject({ type: "document", fileName: "Contrato aluguel.pdf" });
    await processInboundEvent({ db, provider, model: null, google: null, putObject: put, removeObject: remove }, ev);
    await processInboundEvent({ db, provider, model: null, google: null, putObject: put, removeObject: remove }, ev);
    const docs = (await pg.query<{ file_name: string; mime_type: string; visibility: string; owner_id: string; source: string }>(
      "select file_name, mime_type, visibility, owner_id, source from documents where workspace_id = $1", [user.personalWorkspaceId],
    )).rows;
    expect(docs).toEqual([{ file_name: "Contrato-aluguel.pdf", mime_type: "application/pdf", visibility: "private", owner_id: user.id, source: "whatsapp" }]);
    expect(objects.size).toBe(1);
    expect(sent).toHaveLength(1); // reentrega não responde de novo
    expect(sent[0]).toMatch(/Guardei "Contrato-aluguel.pdf" em Documentos/);
  });

  it("tipo é decidido pelo conteúdo: executável disfarçado de PDF é recusado e nada é gravado", async () => {
    const { provider, sent } = evolution();
    const ev = await receive(provider, "DOC-2", { mimetype: "application/pdf", fileName: "fatura.pdf" }, EXE);
    const before = objects.size;
    await processInboundEvent({ db, provider, model: null, google: null, putObject: put, removeObject: remove }, ev);
    expect(sent[0]).toMatch(/Não guardei o arquivo/);
    expect(objects.size).toBe(before);
    expect((await pg.query("select 1 from documents where file_name = 'fatura.pdf'")).rows).toEqual([]);
  });

  it("sem armazenamento configurado: avisa, não perde em silêncio", async () => {
    const { provider, sent } = evolution();
    const ev = await receive(provider, "DOC-3", { mimetype: "application/pdf", fileName: "x.pdf" }, PDF);
    await processInboundEvent({ db, provider, model: null, google: null }, ev);
    expect(sent[0]).toMatch(/armazenamento de documentos não está configurado/);
  });

  it("número não vinculado: nada é gravado nem enviado ao armazenamento (só orientação de vínculo)", async () => {
    const { provider, sent } = evolution();
    const raw = JSON.stringify({ event: "messages.upsert", instance: "gema-ai", data: { key: { id: "DOC-4", remoteJid: "5521999990000@s.whatsapp.net", fromMe: false }, message: { documentMessage: { mimetype: "application/pdf", fileName: "y.pdf" }, base64: PDF } } });
    const ev = (await provider.receive(raw, new Headers({ "x-evo-secret": "s" }))).events[0];
    const objectsBefore = objects.size;
    await processInboundEvent({ db, provider, model: null, google: null, putObject: put, removeObject: remove }, ev);
    expect(sent.every((s) => /crie sua conta/.test(JSON.stringify(s)))).toBe(true); // nenhuma resposta além da orientação
    expect(objects.size).toBe(objectsBefore); // arquivo nunca chega ao bucket
    expect((await pg.query("select 1 from documents where file_name = 'y.pdf'")).rows).toEqual([]);
  });

  it("recusa outro workspace antes do upload e limpa objeto se a gravação falhar", async () => {
    const { storeChannelDocument } = await import("@/server/services/documents");
    const other = await createUser(pg, "other-doc@wa.test");
    const file = { fileName: "teste.pdf", declaredMime: "application/pdf", bytes: new Uint8Array(Buffer.from(PDF, "base64")), sourceMessageId: "denied-doc", source: "whatsapp" as const };
    const before = objects.size;
    const denied = await storeChannelDocument(db, { userId: user.id, workspaceId: other.personalWorkspaceId }, file, put, remove);
    expect(denied.status).toBe("rejected");
    expect(objects.size).toBe(before);
    // Uma violação no INSERT depois do upload deve limpar o objeto e propagar a falha para retry.
    let userCalls = 0;
    const failing: Database = { ...db, asUser: (id, fn) => {
      if (++userCalls === 3) return Promise.reject(new Error("falha simulada após upload"));
      return db.asUser(id, fn);
    } };
    await expect(storeChannelDocument(failing, { userId: user.id, workspaceId: user.personalWorkspaceId }, file, put, remove)).rejects.toThrow("falha simulada após upload");
    expect(userCalls).toBe(3);
    expect(objects.size).toBe(before);
  });

  it("extrato CSV: guardado como documento, nada é lançado, resposta leva à prévia no painel", async () => {
    const { provider, sent } = evolution();
    const csv = "Data;Descrição;Valor\n05/11/2026;Padaria São João;-12,50\n06/11/2026;Salário;3500,00\n";
    const latin1 = Buffer.from(csv, "latin1").toString("base64");
    const ev = await receive(provider, "DOC-CSV", { mimetype: "text/csv", fileName: "extrato-nov.csv" }, latin1);
    await processInboundEvent({ db, provider, model: null, google: null, putObject: put, removeObject: remove }, ev);
    const [doc] = (await pg.query<{ id: string; mime_type: string }>("select id, mime_type from documents where file_name = 'extrato-nov.csv'")).rows;
    expect(doc.mime_type).toBe("text/plain");
    expect(sent[0]).toContain(`/app/financas/importar?documento=${doc.id}`);
    const [{ n }] = (await pg.query<{ n: number }>("select count(*)::int as n from transactions where workspace_id = $1", [user.personalWorkspaceId])).rows;
    expect(n).toBe(0);
    // O arquivo guardado (Latin-1) é lido pelo mesmo importador da tela.
    const { decodeStatementBytes, parseStatement } = await import("@/server/finance/statement-import");
    const parsed = parseStatement("extrato-nov.csv", decodeStatementBytes(new Uint8Array(Buffer.from(latin1, "base64"))));
    expect(parsed.rows.map((r) => [r.description, r.kind, r.amountCents])).toEqual([["Padaria São João", "expense", 1250], ["Salário", "income", 350000]]);
  });

  it("Meta Cloud: mensagem do tipo document é reconhecida com nome do arquivo", async () => {
    const meta = new MetaCloudProvider({ accessToken: "t", phoneNumberId: "PN", appSecret: "app", verifyToken: "v" } as never, (async () => new Response("{}")) as typeof fetch);
    const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: "PN" }, messages: [{ id: "wamid.D", from: "5511912345678", type: "document", document: { id: "MID", mime_type: "application/pdf", filename: "nota.pdf", caption: "guarda" } }] } }] }] };
    const raw = JSON.stringify(payload);
    const { createHmac } = await import("node:crypto");
    const sig = `sha256=${createHmac("sha256", "app").update(raw).digest("hex")}`;
    const r = await meta.receive(raw, new Headers({ "x-hub-signature-256": sig }));
    expect(r.events[0]).toMatchObject({ type: "document", fileName: "nota.pdf", text: "guarda", mediaRef: { id: "MID", mimeType: "application/pdf" } });
  });
});
