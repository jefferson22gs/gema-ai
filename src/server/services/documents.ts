import { randomUUID } from "node:crypto";
import { DomainError, type ServiceDeps } from "../context";

export const ALLOWED_DOC_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain"] as const;
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

/** Assinaturas mágicas: o MIME declarado precisa bater com o conteúdo real. */
export function sniffMime(bytes: Uint8Array): string | null {
  const h = (n: number) => Array.from(bytes.slice(0, n)).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (h(4) === "25504446") return "application/pdf";
  if (h(3) === "ffd8ff") return "image/jpeg";
  if (h(8) === "89504e470d0a1a0a") return "image/png";
  if (h(4) === "52494646" && Array.from(bytes.slice(8, 12)).map((b) => String.fromCharCode(b)).join("") === "WEBP") return "image/webp";
  // texto: sem bytes nulos nos primeiros 1 KB
  const head = bytes.slice(0, 1024);
  if (head.length && !head.includes(0)) return "text/plain";
  return null;
}

export function sanitizeFileName(name: string): string {
  const base = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").slice(0, 100);
  return base || "arquivo";
}

export function validateUpload(fileName: string, declaredMime: string, bytes: Uint8Array): { mime: string; safeName: string } {
  if (bytes.byteLength === 0) throw new DomainError("invalid", "Arquivo vazio.");
  if (bytes.byteLength > MAX_DOC_BYTES) throw new DomainError("invalid", "Arquivo acima de 10 MB.");
  if (!(ALLOWED_DOC_MIME as readonly string[]).includes(declaredMime)) throw new DomainError("invalid", "Tipo de arquivo não permitido (PDF, JPG, PNG, WEBP ou TXT).");
  const sniffed = sniffMime(bytes);
  if (sniffed !== declaredMime) throw new DomainError("invalid", "O conteúdo do arquivo não corresponde ao tipo informado.");
  return { mime: sniffed, safeName: sanitizeFileName(fileName) };
}

export function storagePathFor(workspaceId: string, ownerId: string, safeName: string): string {
  return `${workspaceId}/${ownerId}/${randomUUID()}-${safeName}`;
}

export interface DocumentRow {
  id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  kind: string;
  status: string;
  storage_path: string;
  created_at: Date;
  owner_id: string;
}

export async function listDocuments({ q, ctx }: ServiceDeps): Promise<DocumentRow[]> {
  return q.query<DocumentRow>(
    `select id, file_name, mime_type, size_bytes, kind, status, storage_path, created_at, owner_id
     from documents where workspace_id = $1 and deleted_at is null order by created_at desc limit 200`,
    [ctx.workspaceId],
  );
}

export async function getDocument({ q, ctx }: ServiceDeps, id: string): Promise<DocumentRow | null> {
  const rows = await q.query<DocumentRow>(
    "select id, file_name, mime_type, size_bytes, kind, status, storage_path, created_at, owner_id from documents where id = $1 and workspace_id = $2 and deleted_at is null",
    [id, ctx.workspaceId],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------- WA-06: documento recebido pelo canal

/** Grava bytes no Storage (injetado: Supabase em produção, memória nos testes). true = gravou. */
export type PutObject = (path: string, bytes: Uint8Array, contentType: string) => Promise<boolean>;
export type RemoveObject = (path: string) => Promise<void>;

export type ChannelDocumentResult =
  | { status: "stored"; id: string; fileName: string }
  | { status: "duplicate"; id: string; fileName: string }
  | { status: "rejected"; reason: string };

/**
 * Documento enviado pelo titular no WhatsApp vira documento PRIVADO dele no workspace do canal.
 * Mesmas regras do upload do painel: tipo pelo conteúdo real (não pelo que o provedor declara), 10 MB, limite de
 * armazenamento do plano e RLS do titular (permissão documents.write). Reentrega da mesma mensagem não duplica.
 */
export async function storeChannelDocument(
  db: import("@/lib/db/types").Database,
  owner: { userId: string; workspaceId: string },
  file: { fileName: string; declaredMime: string; bytes: Uint8Array; sourceMessageId: string; source: "whatsapp" },
  put: PutObject,
  remove: RemoveObject,
): Promise<ChannelDocumentResult> {
  const [access] = await db.asUser(owner.userId, (q) => q.query<{ allowed: boolean }>(
    "select app.is_member($1) and app.can($1, 'documents', 'write') as allowed", [owner.workspaceId],
  ));
  if (!access?.allowed) return { status: "rejected", reason: "Sem permissão para guardar documentos neste workspace." };
  const existing = await db.asUser(owner.userId, (q) => q.query<{ id: string; file_name: string }>(
    "select id, file_name from documents where workspace_id = $1 and source = $2 and source_message_id = $3",
    [owner.workspaceId, file.source, file.sourceMessageId],
  ));
  if (existing[0]) return { status: "duplicate", id: existing[0].id, fileName: existing[0].file_name };

  let mime: string, safeName: string;
  try {
    // O provedor às vezes declara "application/octet-stream": vale o conteúdo, desde que seja um tipo aceito.
    const sniffed = sniffMime(file.bytes) ?? file.declaredMime;
    ({ mime, safeName } = validateUpload(file.fileName || "documento", sniffed, file.bytes));
  } catch (e) {
    return { status: "rejected", reason: e instanceof DomainError ? e.message : "Arquivo inválido." };
  }
  const [usage] = await db.asService((q) => q.query<{ used: number; limit_mb: number | null }>(
    `select coalesce((select sum(size_bytes) from documents where workspace_id = $1 and deleted_at is null), 0)::bigint as used,
            app.plan_limit($1, 'storage_mb') as limit_mb`,
    [owner.workspaceId],
  ));
  if (usage?.limit_mb != null && Number(usage.used) + file.bytes.byteLength > usage.limit_mb * 1024 * 1024) {
    return { status: "rejected", reason: "Limite de armazenamento do plano atingido." };
  }
  const path = storagePathFor(owner.workspaceId, owner.userId, safeName);
  if (!(await put(path, file.bytes, mime))) return { status: "rejected", reason: "Falha ao armazenar o arquivo. Tente de novo em instantes." };
  try {
    const row = await db.asUser(owner.userId, async (q) => {
      const [r] = await q.query<{ id: string }>(
        `insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind, source, source_message_id)
         values ($1, $2, $3, $4, $5, $6, 'other', $7, $8)
         on conflict (workspace_id, source, source_message_id) where source_message_id is not null do nothing returning id`,
        [owner.workspaceId, owner.userId, path, safeName, mime, file.bytes.byteLength, file.source, file.sourceMessageId],
      );
      if (r) await q.query("select public.write_audit($1, 'user', 'document.uploaded', 'document', $2, $3)", [owner.workspaceId, r.id, JSON.stringify({ source: file.source })]);
      return r;
    });
    if (!row) {
      // A entrega concorrente venceu: remover apenas o objeto desta tentativa.
      await remove(path);
      const [d] = await db.asUser(owner.userId, (q) => q.query<{ id: string }>("select id from documents where workspace_id = $1 and source = $2 and source_message_id = $3", [owner.workspaceId, file.source, file.sourceMessageId]));
      return { status: "duplicate", id: d.id, fileName: safeName };
    }
    return { status: "stored", id: row.id, fileName: safeName };
  } catch (error) {
    // Falha transitória deve chegar à fila para retry; nunca confirmar gravação que não ocorreu.
    await remove(path);
    throw error;
  }
}
