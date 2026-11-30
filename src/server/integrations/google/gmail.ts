/**
 * Cliente mínimo da Gmail API v1 (somente leitura) — contrato da documentação oficial:
 *  - GET users/me/messages?q=&maxResults=   ⇒ { messages: [{ id, threadId }], nextPageToken?, resultSizeEstimate }
 *  - GET users/me/messages/{id}?format=full  ⇒ Message { id, internalDate, payload: MessagePart }
 *  - GET users/me/messages/{id}/attachments/{attachmentId} ⇒ MessagePartBody { size, data (base64url) }
 * Nunca registra token nem conteúdo de e-mail em log; erros carregam só o status HTTP.
 */
type FetchLike = typeof fetch;

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export interface GmailHeader { name: string; value: string }
export interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
export interface GmailMessage { id: string; threadId?: string; internalDate?: string; payload?: GmailPart }

export class GmailApiError extends Error {
  constructor(public readonly status: number) {
    super(`Gmail API HTTP ${status}`);
    this.name = "GmailApiError";
  }
}

async function getJson<T>(fetchImpl: FetchLike, token: string, url: string): Promise<T> {
  const res = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new GmailApiError(res.status);
  return (await res.json()) as T;
}

export async function listMessageIds(fetchImpl: FetchLike, token: string, query: string, maxResults: number): Promise<string[]> {
  const params = new URLSearchParams({ q: query, maxResults: String(maxResults), includeSpamTrash: "false" });
  const json = await getJson<{ messages?: { id?: string }[] }>(fetchImpl, token, `${BASE}/messages?${params}`);
  return (json.messages ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id));
}

export function getMessage(fetchImpl: FetchLike, token: string, id: string): Promise<GmailMessage> {
  return getJson<GmailMessage>(fetchImpl, token, `${BASE}/messages/${encodeURIComponent(id)}?format=full`);
}

export async function getAttachment(fetchImpl: FetchLike, token: string, messageId: string, attachmentId: string): Promise<Uint8Array> {
  const json = await getJson<{ data?: string }>(fetchImpl, token, `${BASE}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
  return json.data ? new Uint8Array(Buffer.from(json.data, "base64url")) : new Uint8Array();
}

export function header(part: GmailPart | undefined, name: string): string | null {
  const h = part?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? null;
}

/** Percorre a árvore MIME (profundidade limitada). */
export function flattenParts(part: GmailPart | undefined, depth = 0): GmailPart[] {
  if (!part || depth > 8) return [];
  return [part, ...(part.parts ?? []).flatMap((p) => flattenParts(p, depth + 1))];
}

const decodeB64Url = (data: string) => Buffer.from(data, "base64url").toString("utf8");

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|td)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d{1,5});/g, (_, n: string) => String.fromCharCode(Number(n)));
}

/** Texto legível do corpo (text/plain + text/html convertido). Usado só em memória, nunca persistido. */
export function bodyText(message: GmailMessage, maxChars = 100_000): string {
  const texts: string[] = [];
  for (const p of flattenParts(message.payload)) {
    if (p.filename || !p.body?.data) continue;
    if (p.mimeType === "text/plain") texts.push(decodeB64Url(p.body.data));
    else if (p.mimeType === "text/html") texts.push(htmlToText(decodeB64Url(p.body.data)));
  }
  return texts.join("\n").slice(0, maxChars);
}

/** Anexos PDF (boleto costuma vir só no PDF). */
export function pdfAttachments(message: GmailMessage): { attachmentId: string; size: number }[] {
  return flattenParts(message.payload)
    .filter((p) => p.body?.attachmentId && (p.mimeType === "application/pdf" || /\.pdf$/i.test(p.filename ?? "")))
    .map((p) => ({ attachmentId: p.body!.attachmentId!, size: p.body!.size ?? 0 }));
}
