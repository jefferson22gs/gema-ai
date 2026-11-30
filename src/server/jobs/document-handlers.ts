import "server-only";
import { db } from "@/lib/db";
import type { Database } from "@/lib/db/types";
import { generateExpiryAlerts } from "../services/document-library";
import type { JobHandler } from "./queue";

/** Nome do job de varredura diária de vencimentos (DOC-02). */
export const DOCUMENT_EXPIRY_JOB = "documents.expiry_alerts";

/**
 * Fábrica testável: o job roda como serviço (varre todos os workspaces), mas cada notificação vai só para o
 * dono do documento, no workspace do documento, com dedupe por documento + vencimento + janela.
 */
export function createDocumentHandlers(database: Database, clock: () => Date = () => new Date()): Record<string, JobHandler> {
  return {
    [DOCUMENT_EXPIRY_JOB]: async (payload) => {
      const at = typeof payload.now === "string" && !Number.isNaN(Date.parse(payload.now)) ? new Date(payload.now) : clock();
      await database.asService((q) => generateExpiryAlerts(q, at));
    },
  };
}

/** Handlers de documentos para o orquestrador mesclar em JOB_HANDLERS. */
export const DOCUMENT_JOB_HANDLERS: Record<string, JobHandler> = createDocumentHandlers(db);
