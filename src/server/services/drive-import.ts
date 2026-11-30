import type { Database } from "@/lib/db/types";
import { DRIVE_FILE_ID, DriveApiError, downloadFile, getFileMeta } from "../integrations/google/drive";
import { getAccessToken, type GoogleOAuthConfig } from "../integrations/google/oauth";
import { ALLOWED_DOC_MIME, MAX_DOC_BYTES, sniffMime, storagePathFor, validateUpload, type PutObject, type RemoveObject } from "./documents";

type FetchLike = typeof fetch;

export type DriveImportResult =
  | { status: "stored"; id: string; fileName: string }
  | { status: "duplicate"; id: string; fileName: string }
  | { status: "not_connected" }
  | { status: "rejected"; reason: string };

/**
 * DRV-01: importa UM arquivo do Google Drive (escolhido pelo titular) para o cofre de Documentos.
 * Mesmas regras do upload do painel: tipo pelo conteúdo real, 10 MB, limite de armazenamento do plano e RLS do
 * titular (documents.write). Documento nasce PRIVADO; importar o mesmo arquivo de novo não duplica.
 */
export async function importDriveFile(
  db: Database,
  cfg: GoogleOAuthConfig,
  owner: { userId: string; workspaceId: string },
  fileId: string,
  put: PutObject,
  remove: RemoveObject,
  fetchImpl: FetchLike = fetch,
): Promise<DriveImportResult> {
  if (!DRIVE_FILE_ID.test(fileId)) return { status: "rejected", reason: "Identificador de arquivo do Drive inválido." };
  const [access] = await db.asUser(owner.userId, (q) => q.query<{ allowed: boolean }>(
    "select app.is_member($1) and app.can($1, 'documents', 'write') as allowed", [owner.workspaceId],
  ));
  if (!access?.allowed) return { status: "rejected", reason: "Sem permissão para guardar documentos neste workspace." };

  const existing = await db.asUser(owner.userId, (q) => q.query<{ id: string; file_name: string }>(
    "select id, file_name from documents where workspace_id = $1 and source = 'google_drive' and source_message_id = $2",
    [owner.workspaceId, fileId],
  ));
  if (existing[0]) return { status: "duplicate", id: existing[0].id, fileName: existing[0].file_name };

  const token = await getAccessToken(db, cfg, owner.userId, owner.workspaceId, "drive", fetchImpl);
  if (!token) return { status: "not_connected" };

  let bytes: Uint8Array;
  let name: string;
  try {
    const meta = await getFileMeta(fetchImpl, token, fileId);
    if (meta.trashed) return { status: "rejected", reason: "O arquivo está na lixeira do Drive." };
    if (meta.mimeType.startsWith("application/vnd.google-apps.")) {
      return { status: "rejected", reason: "Documentos nativos do Google (Docs, Planilhas) não são importados; exporte como PDF no Drive e escolha o PDF." };
    }
    if (!(ALLOWED_DOC_MIME as readonly string[]).includes(meta.mimeType) && meta.mimeType !== "application/octet-stream") {
      return { status: "rejected", reason: "Tipo de arquivo não permitido (PDF, JPG, PNG, WEBP ou TXT)." };
    }
    if (meta.size !== null && meta.size > MAX_DOC_BYTES) return { status: "rejected", reason: "Arquivo acima de 10 MB." };
    const downloaded = await downloadFile(fetchImpl, token, fileId, MAX_DOC_BYTES);
    if (downloaded === "too_large") return { status: "rejected", reason: "Arquivo acima de 10 MB." };
    bytes = downloaded;
    name = meta.name;
  } catch (e) {
    if (e instanceof DriveApiError) {
      if (e.status === 404) return { status: "rejected", reason: "Arquivo não encontrado ou não autorizado. Escolha o arquivo pelo seletor do Google Drive." };
      if (e.status === 401 || e.status === 403) return { status: "rejected", reason: "O Google recusou o acesso ao arquivo; reconecte o Google Drive." };
      return { status: "rejected", reason: "O Google Drive não respondeu. Tente de novo em instantes." };
    }
    throw e;
  }

  let mime: string, safeName: string;
  try {
    // O Drive pode declarar octet-stream: vale o conteúdo real, desde que seja um tipo aceito.
    ({ mime, safeName } = validateUpload(name || "documento", sniffMime(bytes) ?? "application/octet-stream", bytes));
  } catch (e) {
    return { status: "rejected", reason: e instanceof Error ? e.message : "Arquivo inválido." };
  }

  const [usage] = await db.asService((q) => q.query<{ used: number; limit_mb: number | null }>(
    `select coalesce((select sum(size_bytes) from documents where workspace_id = $1 and deleted_at is null), 0)::bigint as used,
            app.plan_limit($1, 'storage_mb') as limit_mb`,
    [owner.workspaceId],
  ));
  if (usage?.limit_mb != null && Number(usage.used) + bytes.byteLength > usage.limit_mb * 1024 * 1024) {
    return { status: "rejected", reason: "Limite de armazenamento do plano atingido." };
  }

  const path = storagePathFor(owner.workspaceId, owner.userId, safeName);
  if (!(await put(path, bytes, mime))) return { status: "rejected", reason: "Falha ao armazenar o arquivo. Tente de novo em instantes." };
  try {
    const row = await db.asUser(owner.userId, async (q) => {
      const [r] = await q.query<{ id: string }>(
        `insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind, source, source_message_id)
         values ($1, $2, $3, $4, $5, $6, 'other', 'google_drive', $7)
         on conflict (workspace_id, source, source_message_id) where source_message_id is not null do nothing returning id`,
        [owner.workspaceId, owner.userId, path, safeName, mime, bytes.byteLength, fileId],
      );
      if (r) await q.query("select public.write_audit($1, 'user', 'document.uploaded', 'document', $2, $3)", [owner.workspaceId, r.id, JSON.stringify({ source: "google_drive" })]);
      return r;
    });
    if (!row) {
      await remove(path);
      const [d] = await db.asUser(owner.userId, (q) => q.query<{ id: string; file_name: string }>(
        "select id, file_name from documents where workspace_id = $1 and source = 'google_drive' and source_message_id = $2", [owner.workspaceId, fileId],
      ));
      return { status: "duplicate", id: d.id, fileName: d.file_name };
    }
    return { status: "stored", id: row.id, fileName: safeName };
  } catch (error) {
    await remove(path);
    throw error;
  }
}
