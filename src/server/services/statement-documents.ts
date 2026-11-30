import "server-only";
import { db } from "@/lib/db";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { DomainError } from "../context";
import { MAX_IMPORT_BYTES, StatementError, decodeStatementBytes, looksLikeStatementFile } from "../finance/statement-import";

/**
 * Lê um extrato (CSV/OFX) já guardado no cofre — ex.: planilha enviada pelo WhatsApp — para a prévia de importação.
 * A existência e o acesso são conferidos sob RLS do titular ANTES de baixar do Storage; nada é gravado aqui
 * (a importação continua exigindo prévia e confirmação na tela).
 */
export async function readStatementDocument(userId: string, workspaceId: string, documentId: string): Promise<{ name: string; text: string }> {
  const [doc] = await db.asUser(userId, (q) => q.query<{ file_name: string; storage_path: string; size_bytes: number }>(
    "select file_name, storage_path, size_bytes from documents where id = $1 and workspace_id = $2 and deleted_at is null",
    [documentId, workspaceId],
  ));
  if (!doc) throw new DomainError("not_found", "Documento não encontrado.");
  if (!looksLikeStatementFile(doc.file_name)) throw new StatementError("Este documento não é um extrato OFX ou CSV.");
  if (Number(doc.size_bytes) > MAX_IMPORT_BYTES) throw new StatementError("Arquivo muito grande para importar (máximo ~900 KB).");
  const storage = createSupabaseAdminClient();
  if (!storage) throw new DomainError("not_configured", "Armazenamento de documentos não configurado.");
  const file = await storage.storage.from("documents").download(doc.storage_path);
  if (file.error || !file.data) throw new DomainError("not_found", "Não foi possível ler o arquivo do cofre.");
  return { name: doc.file_name, text: decodeStatementBytes(new Uint8Array(await file.data.arrayBuffer())) };
}
