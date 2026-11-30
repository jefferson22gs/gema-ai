import { deflateSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { completeGoogleOAuth, getAccessToken, revokeGoogle, startGoogleOAuth } from "@/server/integrations/google/oauth";
import { GMAIL_BILL_QUERY, confirmBillSuggestion, dismissBillSuggestion, listBillSuggestions, scanGmailForBills } from "@/server/services/gmail-bills";
import { importDriveFile } from "@/server/services/drive-import";
import type { PutObject } from "@/server/services/documents";
import { createTestDb, createUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite;
let db: Database;
let user: { id: string; personalWorkspaceId: string };
const cfg = { clientId: "cid", clientSecret: "csecret", redirectUri: "https://app.test/api/oauth/google/callback", encryptionKey: Buffer.alloc(32, 7).toString("base64") };
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const DRIVE = "https://www.googleapis.com/auth/drive.file";

// Linhas SINTÉTICAS (DV válido, campo livre fictício) — ver tests/unit/boleto.test.ts.
const BANC_001 = "00190000090000000000000000000174216560000015990";
const BANC_SEM_VALOR = "23799876504321098765743210987657800000000000000";
const ARR_MOD10 = "836400000011234500010009000000000000000000010009";
const SENTINEL_BODY = "corpo-privado-zq7-unico";

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const pdfWith = (text: string) => {
  const stream = deflateSync(Buffer.from(`BT (${text}) Tj ET`, "latin1"));
  return Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), stream, Buffer.from("\nendstream\nendobj\n%%EOF", "latin1")]);
};

/** Servidor Google simulado conforme a documentação (Gmail v1 / Drive v3) — exclusivo de teste. */
const calls: { url: string; auth: string | null }[] = [];
let grantedScope = "";
const PDF_BYTES = Buffer.from("%PDF-1.4\n%%EOF");
const googleFetch = (async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
  const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    const p = new URLSearchParams(String(init?.body ?? ""));
    if (p.get("grant_type") === "authorization_code" && p.get("code") === "good-code") {
      return json(200, { access_token: `at-${p.get("code_verifier")!.slice(0, 4)}`, refresh_token: "rt-x", expires_in: 3600, scope: grantedScope });
    }
    return json(400, { error: "invalid_grant" });
  }
  if (url.startsWith("https://oauth2.googleapis.com/revoke")) return new Response("", { status: 200 });

  // ---- Gmail API v1
  const gm = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
  if (url.startsWith(`${gm}?`)) {
    return json(200, { messages: [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }, { id: "m3", threadId: "t3" }, { id: "m4", threadId: "t4" }], resultSizeEstimate: 4 });
  }
  if (url.startsWith(`${gm}/m1?`)) {
    return json(200, {
      id: "m1", internalDate: String(Date.UTC(2026, 10, 28, 12)),
      payload: {
        mimeType: "multipart/alternative",
        headers: [{ name: "Subject", value: `Sua fatura de novembro chegou — ${"x".repeat(200)}` }, { name: "From", value: "Cobrança <cobranca@empresa-exemplo.test>" }],
        parts: [
          { mimeType: "text/plain", body: { data: b64(`${SENTINEL_BODY}\nLinha digitável: 00190.00009 00000.000000 00000.000174 2 16560000015990\nLuz: ${ARR_MOD10}`) } },
          { mimeType: "text/html", body: { data: b64(`<p>${SENTINEL_BODY}</p>`) } },
        ],
      },
    });
  }
  if (url.startsWith(`${gm}/m2?`)) {
    // Lembrete do MESMO boleto: não pode gerar segunda sugestão.
    return json(200, { id: "m2", internalDate: String(Date.UTC(2026, 10, 29)), payload: { mimeType: "text/plain", headers: [{ name: "Subject", value: "Lembrete" }], body: { data: b64(`Pague: ${BANC_001}`) } } });
  }
  if (url.startsWith(`${gm}/m3?`)) {
    // Boleto só no PDF anexo, sem valor/vencimento na linha: vêm do texto.
    return json(200, {
      id: "m3", internalDate: String(Date.UTC(2026, 10, 30)),
      payload: {
        mimeType: "multipart/mixed", headers: [{ name: "Subject", value: "Boleto condomínio" }, { name: "From", value: "adm@condominio.test" }],
        parts: [{ mimeType: "text/plain", body: { data: b64("Segue o boleto em anexo.") } }, { mimeType: "application/pdf", filename: "boleto.pdf", body: { attachmentId: "att-1", size: 500 } }],
      },
    });
  }
  if (url.startsWith(`${gm}/m3/attachments/att-1`)) return json(200, { size: 500, data: b64(pdfWith(`Vencimento: 15/12/2026 Valor do documento: R$ 850,00 ${BANC_SEM_VALOR}`)) });
  if (url.startsWith(`${gm}/m4?`)) {
    // Número com DV errado (ex.: pedido/protocolo): nunca vira sugestão.
    return json(200, { id: "m4", internalDate: String(Date.UTC(2026, 10, 30)), payload: { mimeType: "text/plain", headers: [{ name: "Subject", value: "Pedido" }], body: { data: b64(`Protocolo ${"1".repeat(47)}`) } } });
  }

  // ---- Drive API v3
  const dv = "https://www.googleapis.com/drive/v3/files/";
  const media = new URL(url).searchParams.get("alt") === "media";
  const id = decodeURIComponent(new URL(url).pathname.split("/").at(-1)!);
  if (url.startsWith(dv)) {
    const files: Record<string, { meta: Record<string, unknown>; bytes?: Buffer }> = {
      "pdf-file-0001": { meta: { id: "pdf-file-0001", name: "Contrato aluguel.pdf", mimeType: "application/pdf", size: String(PDF_BYTES.length), trashed: false }, bytes: PDF_BYTES },
      "fake-pdf-0002": { meta: { id: "fake-pdf-0002", name: "falso.pdf", mimeType: "application/pdf", size: "4", trashed: false }, bytes: Buffer.from([0, 1, 2, 3]) },
      "gdoc-file-0003": { meta: { id: "gdoc-file-0003", name: "Planilha", mimeType: "application/vnd.google-apps.spreadsheet", trashed: false } },
      "huge-file-0004": { meta: { id: "huge-file-0004", name: "grande.pdf", mimeType: "application/pdf", size: String(11 * 1024 * 1024), trashed: false } },
      "lies-size-0005": { meta: { id: "lies-size-0005", name: "mente.pdf", mimeType: "application/pdf", size: "10", trashed: false }, bytes: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(10 * 1024 * 1024 + 10, 32)]) },
    };
    const f = files[id];
    if (!f) return json(404, { error: { code: 404, message: "File not found" } });
    if (!media) return json(200, f.meta);
    if (!f.bytes) return json(403, { error: { code: 403, message: "Use Export" } });
    return new Response(new Uint8Array(f.bytes), { status: 200, headers: { "content-type": String(f.meta.mimeType) } });
  }
  throw new Error(`rota não simulada: ${url}`);
}) as typeof fetch;

async function connect(product: "gmail" | "drive" | "calendar", scope: string) {
  const url = new URL(await startGoogleOAuth(db, cfg, user.id, user.personalWorkspaceId, product));
  grantedScope = scope;
  return { url, result: await completeGoogleOAuth(db, cfg, user.id, { state: url.searchParams.get("state"), code: "good-code", error: null }, googleFetch) };
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  user = await createUser(pg, "mail@example.test");
});

const actor = () => ({ userId: user.id, workspaceId: user.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-11-30T15:00:00Z") });
const deps = (q: Parameters<Parameters<Database["asUser"]>[1]>[0]) => ({ q, ctx: { ...actor(), channel: "dashboard" as const } });

describe("OAuth incremental Gmail/Drive (MAIL-01/DRV-01)", () => {
  it("cada produto pede só o próprio escopo, mantendo include_granted_scopes", async () => {
    const gmail = new URL(await startGoogleOAuth(db, cfg, user.id, user.personalWorkspaceId, "gmail"));
    expect(gmail.searchParams.get("scope")).toBe(GMAIL);
    expect(gmail.searchParams.get("include_granted_scopes")).toBe("true");
    const drive = new URL(await startGoogleOAuth(db, cfg, user.id, user.personalWorkspaceId, "drive"));
    expect(drive.searchParams.get("scope")).toBe(DRIVE);
    const cal = new URL(await startGoogleOAuth(db, cfg, user.id, user.personalWorkspaceId, "calendar"));
    expect(cal.searchParams.get("scope")).not.toMatch(/gmail|drive/);
  });

  it("sem credencial Gmail, a varredura responde 'não conectado' e não chama o Gmail", async () => {
    const before = calls.length;
    expect(await scanGmailForBills(db, cfg, actor(), googleFetch)).toEqual({ status: "not_connected" });
    expect(calls.slice(before).some((c) => c.url.includes("gmail.googleapis.com"))).toBe(false);
  });

  it("consentimento granular sem o escopo do Gmail não conecta nem guarda token", async () => {
    const { result } = await connect("gmail", "openid");
    expect(result).toEqual({ ok: false, error: "A permissão necessária não foi concedida no Google." });
    const { rows } = await pg.query<{ status: string; n: number }>(
      "select i.status, (select count(*) from encrypted_oauth_tokens t where t.integration_id = i.id)::int as n from integrations i where provider = 'google_gmail'",
    );
    expect(rows).toEqual([{ status: "error", n: 0 }]);
    expect(await getAccessToken(db, cfg, user.id, user.personalWorkspaceId, "gmail", googleFetch)).toBeNull();
  });

  it("Gmail conectado com o escopo concedido; token cifrado e separado da Agenda", async () => {
    const { result } = await connect("gmail", `${GMAIL} https://www.googleapis.com/auth/calendar.events`);
    expect(result.ok).toBe(true);
    expect(await getAccessToken(db, cfg, user.id, user.personalWorkspaceId, "gmail", googleFetch)).toMatch(/^at-/);
    expect(await getAccessToken(db, cfg, user.id, user.personalWorkspaceId, "drive", googleFetch)).toBeNull();
    const { rows } = await pg.query<{ ciphertext: string }>("select ciphertext from encrypted_oauth_tokens");
    for (const r of rows) expect(r.ciphertext).not.toMatch(/at-|rt-x/);
  });
});

describe("Gmail: boletos viram SUGESTÃO (MAIL-01)", () => {
  it("varre mensagens recentes e propõe só boletos com DV válido, sem duplicar", async () => {
    const r = await scanGmailForBills(db, cfg, actor(), googleFetch);
    expect(r).toEqual({ status: "ok", scanned: 4, found: 4, created: 3 });
    const list = calls.find((c) => c.url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?"))!;
    expect(new URL(list.url).searchParams.get("q")).toBe(GMAIL_BILL_QUERY);
    expect(new URL(list.url).searchParams.get("includeSpamTrash")).toBe("false");
    expect(list.auth).toMatch(/^Bearer at-/);

    const rows = await db.asUser(user.id, (q) => listBillSuggestions(deps(q)));
    const byLine = Object.fromEntries(rows.map((s) => [s.digitable_line, s]));
    expect(Object.keys(byLine).sort()).toEqual([BANC_001, BANC_SEM_VALOR, ARR_MOD10].sort());
    expect(byLine[BANC_001]).toMatchObject({ gmail_message_id: "m1", amount_cents: 15_990, due_on: "2026-12-10", boleto_kind: "bancario", status: "suggested" });
    expect(byLine[BANC_001].subject!.length).toBeLessThanOrEqual(120);
    expect(byLine[BANC_SEM_VALOR]).toMatchObject({ gmail_message_id: "m3", amount_cents: 85_000, due_on: "2026-12-15" });
    expect(byLine[ARR_MOD10]).toMatchObject({ amount_cents: 12_345, due_on: null });
  });

  it("nada foi lançado nem pago automaticamente e o corpo do e-mail não foi guardado", async () => {
    const tx = await pg.query("select 1 from transactions where workspace_id = $1", [user.personalWorkspaceId]);
    expect(tx.rows).toHaveLength(0);
    const dump = JSON.stringify((await pg.query("select * from gmail_bill_suggestions")).rows) + JSON.stringify((await pg.query("select * from audit_logs")).rows);
    expect(dump).not.toContain(SENTINEL_BODY);
    expect(dump).not.toContain("Segue o boleto em anexo");
  });

  it("varrer de novo é idempotente", async () => {
    expect(await scanGmailForBills(db, cfg, actor(), googleFetch)).toMatchObject({ status: "ok", created: 0 });
  });

  it("confirmar cria conta a pagar PENDENTE (boleto), uma única vez", async () => {
    const [s] = await db.asUser(user.id, (q) => listBillSuggestions(deps(q))).then((r) => r.filter((x) => x.digitable_line === BANC_001));
    const { transactionId } = await db.asUser(user.id, (q) => confirmBillSuggestion(deps(q), s.id));
    const { rows } = await pg.query<{ status: string; amount_cents: number; due_on: string; payment_method: string; kind: string }>(
      "select status, amount_cents, due_on, payment_method, kind from transactions where id = $1", [transactionId],
    );
    expect(rows[0]).toEqual({ status: "pending", amount_cents: 15_990, due_on: "2026-12-10", payment_method: "boleto", kind: "expense" });
    await expect(db.asUser(user.id, (q) => confirmBillSuggestion(deps(q), s.id))).rejects.toThrow("já foi confirmada");
  });

  it("sem vencimento a confirmação exige o dado do titular; descartar não lança nada", async () => {
    const [arr] = await db.asUser(user.id, (q) => listBillSuggestions(deps(q))).then((r) => r.filter((x) => x.digitable_line === ARR_MOD10));
    await expect(db.asUser(user.id, (q) => confirmBillSuggestion(deps(q), arr.id))).rejects.toThrow("vencimento");
    const ok = await db.asUser(user.id, (q) => confirmBillSuggestion(deps(q), arr.id, { dueOn: "2026-12-20" }));
    expect(ok.transactionId).toBeTruthy();
    const [cond] = await db.asUser(user.id, (q) => listBillSuggestions(deps(q)));
    expect(await db.asUser(user.id, (q) => dismissBillSuggestion(deps(q), cond.id))).toBe(true);
    expect(await db.asUser(user.id, (q) => dismissBillSuggestion(deps(q), cond.id))).toBe(false);
    const { rows } = await pg.query<{ n: number }>("select count(*)::int as n from transactions where workspace_id = $1", [user.personalWorkspaceId]);
    expect(rows[0].n).toBe(2);
  });

  it("token recusado pelo Google vira mensagem de reconexão, sem dados", async () => {
    const denied = (async (input: string | URL, init?: RequestInit) =>
      String(input).includes("gmail.googleapis.com") ? new Response("{}", { status: 401 }) : googleFetch(input, init)) as typeof fetch;
    expect(await scanGmailForBills(db, cfg, actor(), denied)).toEqual({ status: "error", message: "O Google recusou o acesso ao Gmail; reconecte a integração." });
  });
});

describe("Drive → cofre de Documentos (DRV-01)", () => {
  const objects = new Map<string, Uint8Array>();
  const put: PutObject = async (path, bytes) => { objects.set(path, bytes); return true; };
  const remove = async (path: string) => { objects.delete(path); };
  const owner = () => ({ userId: user.id, workspaceId: user.personalWorkspaceId });

  it("sem Drive conectado ⇒ not_connected, sem chamar a API", async () => {
    const before = calls.length;
    expect(await importDriveFile(db, cfg, owner(), "pdf-file-0001", put, remove, googleFetch)).toEqual({ status: "not_connected" });
    expect(calls.slice(before).some((c) => c.url.includes("/drive/v3/"))).toBe(false);
  });

  it("importa PDF escolhido: documento privado, origem google_drive, sem duplicar", async () => {
    expect((await connect("drive", DRIVE)).result.ok).toBe(true);
    const r = await importDriveFile(db, cfg, owner(), "pdf-file-0001", put, remove, googleFetch);
    expect(r).toMatchObject({ status: "stored", fileName: "Contrato-aluguel.pdf" });
    const media = calls.find((c) => c.url.includes("pdf-file-0001") && c.url.includes("alt=media"))!;
    expect(media.auth).toMatch(/^Bearer at-/);
    const meta = calls.find((c) => c.url.includes("pdf-file-0001") && c.url.includes("fields="))!;
    expect(new URL(meta.url).searchParams.get("fields")).toBe("id,name,mimeType,size,trashed");
    const { rows } = await pg.query<{ source: string; source_message_id: string; visibility: string; mime_type: string }>(
      "select source, source_message_id, visibility, mime_type from documents where source = 'google_drive'",
    );
    expect(rows).toEqual([{ source: "google_drive", source_message_id: "pdf-file-0001", visibility: "private", mime_type: "application/pdf" }]);
    expect(objects.size).toBe(1);
    const again = await importDriveFile(db, cfg, owner(), "pdf-file-0001", put, remove, googleFetch);
    expect(again.status).toBe("duplicate");
    expect(objects.size).toBe(1);
  });

  it("reaproveita a validação do upload: conteúdo real, Google nativo, 10 MB, id inválido, sem acesso", async () => {
    expect(await importDriveFile(db, cfg, owner(), "fake-pdf-0002", put, remove, googleFetch)).toMatchObject({ status: "rejected" });
    expect(await importDriveFile(db, cfg, owner(), "gdoc-file-0003", put, remove, googleFetch)).toMatchObject({ status: "rejected", reason: expect.stringContaining("exporte como PDF") });
    expect(await importDriveFile(db, cfg, owner(), "huge-file-0004", put, remove, googleFetch)).toEqual({ status: "rejected", reason: "Arquivo acima de 10 MB." });
    expect(await importDriveFile(db, cfg, owner(), "lies-size-0005", put, remove, googleFetch)).toEqual({ status: "rejected", reason: "Arquivo acima de 10 MB." });
    expect(await importDriveFile(db, cfg, owner(), "../../etc/passwd", put, remove, googleFetch)).toEqual({ status: "rejected", reason: "Identificador de arquivo do Drive inválido." });
    expect(await importDriveFile(db, cfg, owner(), "not-picked-0009", put, remove, googleFetch)).toMatchObject({ status: "rejected", reason: expect.stringContaining("seletor") });
    expect(objects.size).toBe(1);
  });

  it("limite de armazenamento do plano é respeitado", async () => {
    const plan = (await pg.query<{ id: string; limits: unknown }>("select p.id, p.limits from plans p join subscriptions s on s.plan_id = p.id where s.workspace_id = $1", [user.personalWorkspaceId])).rows[0];
    await pg.query("update plans set limits = jsonb_set(limits, '{storage_mb}', '0') where id = $1", [plan.id]);
    await pg.query("delete from documents where source = 'google_drive'");
    try {
      expect(await importDriveFile(db, cfg, owner(), "pdf-file-0001", put, remove, googleFetch)).toEqual({ status: "rejected", reason: "Limite de armazenamento do plano atingido." });
    } finally {
      await pg.query("update plans set limits = $2 where id = $1", [plan.id, JSON.stringify(plan.limits)]);
    }
  });

  it("desconectar o Drive remove o token e bloqueia novas importações", async () => {
    await revokeGoogle(db, cfg, user.id, user.personalWorkspaceId, "drive", googleFetch);
    expect(await importDriveFile(db, cfg, owner(), "pdf-file-0002x", put, remove, googleFetch)).toEqual({ status: "not_connected" });
    expect(await getAccessToken(db, cfg, user.id, user.personalWorkspaceId, "gmail", googleFetch)).toMatch(/^at-/);
  });
});
