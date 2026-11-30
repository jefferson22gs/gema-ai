import type { Database } from "@/lib/db/types";
import { extractPdfText } from "@/lib/pdf-text";
import { localDateString } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";
import { findAmountCents, findBoletos, findDueDate } from "../finance/boleto";
import { getAccessToken, type GoogleOAuthConfig } from "../integrations/google/oauth";
import { GmailApiError, bodyText, getAttachment, getMessage, header, listMessageIds, pdfAttachments } from "../integrations/google/gmail";
import { createTransaction } from "./finance";

type FetchLike = typeof fetch;

/** Busca do Gmail: últimos 30 dias, termos típicos de cobrança. Spam/lixeira ficam de fora. */
export const GMAIL_BILL_QUERY = 'newer_than:30d (boleto OR "linha digitável" OR "linha digitavel" OR "código de barras" OR fatura OR vencimento)';
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_PDFS_PER_MESSAGE = 2;

export interface BillSuggestionRow {
  id: string;
  gmail_message_id: string;
  subject: string | null;
  sender: string | null;
  email_date: string | null;
  digitable_line: string;
  boleto_kind: "bancario" | "arrecadacao";
  amount_cents: number | null;
  due_on: string | null;
  status: "suggested" | "confirmed" | "dismissed";
  transaction_id: string | null;
  created_at: Date;
}

export type GmailScanResult =
  | { status: "not_connected" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ok"; scanned: number; found: number; created: number };

const truncate = (s: string | null, n: number) => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null);

/**
 * MAIL-01: varre mensagens recentes do Gmail do titular e grava SUGESTÕES de conta a pagar para boletos com
 * linha digitável válida (DV FEBRABAN). Nunca lança nem paga; nunca persiste corpo/anexo — só o mínimo.
 */
export async function scanGmailForBills(
  db: Database,
  cfg: GoogleOAuthConfig,
  actor: { userId: string; workspaceId: string; timezone: string; now: Date },
  fetchImpl: FetchLike = fetch,
  opts: { maxMessages?: number } = {},
): Promise<GmailScanResult> {
  const [access] = await db.asUser(actor.userId, (q) => q.query<{ allowed: boolean }>(
    "select app.is_member($1) and app.can($1, 'finance', 'write') as allowed", [actor.workspaceId],
  ));
  if (!access?.allowed) return { status: "forbidden" };
  const token = await getAccessToken(db, cfg, actor.userId, actor.workspaceId, "gmail", fetchImpl);
  if (!token) return { status: "not_connected" };

  const today = localDateString(actor.now, actor.timezone);
  const candidates: Omit<BillSuggestionRow, "id" | "status" | "transaction_id" | "created_at">[] = [];
  let scanned = 0;
  try {
    const ids = await listMessageIds(fetchImpl, token, GMAIL_BILL_QUERY, Math.min(Math.max(opts.maxMessages ?? 20, 1), 50));
    for (const id of ids) {
      scanned++;
      const msg = await getMessage(fetchImpl, token, id);
      const subject = header(msg.payload, "Subject");
      const sender = header(msg.payload, "From");
      const ms = Number(msg.internalDate);
      const emailDate = Number.isFinite(ms) && ms > 0 ? localDateString(new Date(ms), actor.timezone) : null;
      const ref = emailDate ?? today;
      // Texto só em memória, descartado ao fim da iteração.
      let text = `${subject ?? ""}\n${bodyText(msg)}`;
      let boletos = findBoletos(text, ref);
      if (!boletos.length) {
        for (const att of pdfAttachments(msg).filter((a) => a.size <= MAX_PDF_BYTES).slice(0, MAX_PDFS_PER_MESSAGE)) {
          const bytes = await getAttachment(fetchImpl, token, msg.id, att.attachmentId);
          if (bytes.byteLength > MAX_PDF_BYTES) continue;
          const pdfText = extractPdfText(bytes);
          boletos = findBoletos(pdfText, ref);
          if (boletos.length) { text = `${text}\n${pdfText}`; break; }
        }
      }
      for (const b of boletos) {
        candidates.push({
          gmail_message_id: msg.id,
          subject: truncate(subject, 120),
          sender: truncate(sender, 200),
          email_date: emailDate,
          digitable_line: b.digitableLine,
          boleto_kind: b.kind,
          // Valor/vencimento da própria linha (determinístico); o texto só completa quando a linha não traz.
          amount_cents: b.amountCents ?? findAmountCents(text),
          due_on: b.dueDate ?? findDueDate(text),
        });
      }
    }
  } catch (e) {
    if (e instanceof GmailApiError) {
      return { status: "error", message: e.status === 401 || e.status === 403 ? "O Google recusou o acesso ao Gmail; reconecte a integração." : "O Gmail não respondeu. Tente de novo em instantes." };
    }
    throw e;
  }

  const created = await db.asUser(actor.userId, async (q) => {
    let n = 0;
    for (const c of candidates) {
      const rows = await q.query(
        `insert into gmail_bill_suggestions (workspace_id, owner_id, gmail_message_id, subject, sender, email_date, digitable_line, boleto_kind, amount_cents, due_on)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (workspace_id, owner_id, digitable_line) do nothing returning id`,
        [actor.workspaceId, actor.userId, c.gmail_message_id, c.subject, c.sender, c.email_date, c.digitable_line, c.boleto_kind, c.amount_cents, c.due_on],
      );
      n += rows.length;
    }
    if (n) await q.query("select public.write_audit($1, 'user', 'gmail.bills_suggested', 'gmail_bill_suggestion', null, $2)", [actor.workspaceId, JSON.stringify({ created: n })]);
    return n;
  });
  return { status: "ok", scanned, found: candidates.length, created };
}

export async function listBillSuggestions({ q, ctx }: ServiceDeps, status: BillSuggestionRow["status"] = "suggested"): Promise<BillSuggestionRow[]> {
  return q.query<BillSuggestionRow>(
    `select id, gmail_message_id, subject, sender, email_date, digitable_line, boleto_kind, amount_cents, due_on, status, transaction_id, created_at
     from gmail_bill_suggestions where workspace_id = $1 and owner_id = $2 and status = $3
     order by due_on nulls last, created_at desc limit 100`,
    [ctx.workspaceId, ctx.userId, status],
  );
}

/**
 * Titular confirma a sugestão ⇒ vira conta a pagar PENDENTE (nunca paga). Valor/vencimento podem ser corrigidos
 * pelo titular; sem valor ou vencimento a confirmação é recusada. Idempotente por sugestão.
 */
export async function confirmBillSuggestion(
  deps: ServiceDeps,
  id: string,
  override: { amountCents?: number | null; dueOn?: string | null; description?: string | null } = {},
): Promise<{ transactionId: string }> {
  const [s] = await deps.q.query<BillSuggestionRow>(
    "select * from gmail_bill_suggestions where id = $1 and workspace_id = $2 and owner_id = $3",
    [id, deps.ctx.workspaceId, deps.ctx.userId],
  );
  if (!s) throw new DomainError("not_found", "Sugestão não encontrada.");
  if (s.status !== "suggested") throw new DomainError("conflict", s.status === "confirmed" ? "Esta sugestão já foi confirmada." : "Esta sugestão foi descartada.");
  const amountCents = override.amountCents ?? s.amount_cents;
  const dueOn = override.dueOn ?? s.due_on;
  if (!amountCents || !Number.isInteger(amountCents) || amountCents <= 0) throw new DomainError("invalid", "Informe o valor do boleto antes de confirmar.");
  if (!dueOn || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new DomainError("invalid", "Informe o vencimento do boleto antes de confirmar.");
  const description = (override.description?.trim() || `Boleto: ${s.subject ?? s.sender ?? "e-mail"}`).slice(0, 200);
  const { transaction } = await createTransaction(deps, {
    kind: "expense",
    description,
    amountCents,
    occurredOn: dueOn,
    dueOn,
    status: "pending",
    paymentMethod: "boleto",
    source: "import",
    idempotencyKey: `gmail-boleto:${s.id}`,
  });
  const updated = await deps.q.query(
    "update gmail_bill_suggestions set status = 'confirmed', transaction_id = $3, decided_at = now() where id = $1 and owner_id = $2 and status = 'suggested' returning id",
    [s.id, deps.ctx.userId, transaction.id],
  );
  if (!updated.length) throw new DomainError("conflict", "Esta sugestão já foi decidida.");
  await deps.q.query("select public.write_audit($1, 'user', 'gmail.bill_confirmed', 'transaction', $2, '{}'::jsonb)", [deps.ctx.workspaceId, transaction.id]);
  return { transactionId: transaction.id };
}

export async function dismissBillSuggestion({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query(
    "update gmail_bill_suggestions set status = 'dismissed', decided_at = now() where id = $1 and workspace_id = $2 and owner_id = $3 and status = 'suggested' returning id",
    [id, ctx.workspaceId, ctx.userId],
  );
  return rows.length > 0;
}
