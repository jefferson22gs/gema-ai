/**
 * Cliente mínimo da Google Drive API v3 — contrato da documentação oficial:
 *  - GET files/{fileId}?fields=id,name,mimeType,size,trashed&supportsAllDrives=true ⇒ metadados
 *  - GET files/{fileId}?alt=media&supportsAllDrives=true ⇒ bytes do arquivo (não serve para Docs/Planilhas nativos)
 * Com o escopo `drive.file`, só responde para arquivos que o titular escolheu no Google Picker (ou que o app criou);
 * qualquer outro id devolve 404 — é o comportamento esperado, não um erro do App Assessor.
 */
type FetchLike = typeof fetch;

const BASE = "https://www.googleapis.com/drive/v3/files";

export interface DriveFileMeta { id: string; name: string; mimeType: string; size: number | null; trashed: boolean }

export class DriveApiError extends Error {
  constructor(public readonly status: number) {
    super(`Drive API HTTP ${status}`);
    this.name = "DriveApiError";
  }
}

export const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;

export async function getFileMeta(fetchImpl: FetchLike, token: string, fileId: string): Promise<DriveFileMeta> {
  const params = new URLSearchParams({ fields: "id,name,mimeType,size,trashed", supportsAllDrives: "true" });
  const res = await fetchImpl(`${BASE}/${encodeURIComponent(fileId)}?${params}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new DriveApiError(res.status);
  const j = (await res.json()) as { id?: string; name?: string; mimeType?: string; size?: string; trashed?: boolean };
  // A API devolve `size` como string (int64); ausente para arquivos nativos do Google.
  const size = j.size !== undefined && /^\d+$/.test(j.size) ? Number(j.size) : null;
  return { id: j.id ?? fileId, name: j.name ?? "arquivo", mimeType: j.mimeType ?? "application/octet-stream", size, trashed: j.trashed === true };
}

/** Baixa o conteúdo, abortando se passar de `maxBytes` (não confia só no `size` dos metadados). */
export async function downloadFile(fetchImpl: FetchLike, token: string, fileId: string, maxBytes: number): Promise<Uint8Array | "too_large"> {
  const params = new URLSearchParams({ alt: "media", supportsAllDrives: "true" });
  const res = await fetchImpl(`${BASE}/${encodeURIComponent(fileId)}?${params}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new DriveApiError(res.status);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return "too_large";
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    return all.byteLength > maxBytes ? "too_large" : all;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
  return out;
}
