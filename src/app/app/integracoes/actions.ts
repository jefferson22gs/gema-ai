"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError } from "@/server/context";
import { rateLimit } from "@/server/http";
import { revokeGoogle } from "@/server/integrations/google/oauth";
import { syncGoogleCalendar } from "@/server/integrations/google/sync";
import { confirmPhoneVerification, createLinkCode, startPhoneVerification, unlinkChannel } from "@/server/messaging/verification";
import { documentStorage, googleConfig, primaryWhatsAppFresh } from "@/server/runtime";
import { cachedSetting } from "@/server/admin/settings";
import { actorContext, requireSession } from "@/server/session";
import { confirmBillSuggestion, dismissBillSuggestion, scanGmailForBills } from "@/server/services/gmail-bills";
import { importDriveFile } from "@/server/services/drive-import";
import { toCents } from "@/lib/money";
import type { ActionState } from "../actions";

export async function startWhatsAppVerification(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await requireSession();
  const provider = await primaryWhatsAppFresh();
  if (!provider) return { error: "Canal WhatsApp não configurado nesta instalação." };
  if (!(await rateLimit(`wa-verify:${s.userId}`, 3, 3600))) return { error: "Limite de envios de código atingido. Tente mais tarde." };
  try {
    const r = await startPhoneVerification({ db, provider }, s.userId, s.workspace.id, String(form.get("phone") ?? ""));
    return r.sent ? { ok: true, message: "Código enviado pelo WhatsApp. Digite-o abaixo." } : { error: `Não foi possível enviar o código: ${r.error}` };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Falha ao iniciar verificação." };
  }
}

export async function confirmWhatsAppVerification(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await requireSession();
  const provider = await primaryWhatsAppFresh();
  if (!provider) return { error: "Canal WhatsApp não configurado." };
  const code = z.string().regex(/^\d{6}$/).safeParse(String(form.get("code") ?? "").trim());
  if (!code.success) return { error: "Informe o código de 6 dígitos." };
  const ok = await confirmPhoneVerification(db, provider.name, s.userId, code.data);
  if (!ok) return { error: "Código inválido ou expirado." };
  refresh();
  return { ok: true, message: "Número verificado. Você já pode falar com o App Assessor pelo WhatsApp." };
}

export async function revokeWhatsApp(form: FormData) {
  const s = await requireSession();
  const id = z.string().uuid().parse(form.get("id"));
  await unlinkChannel(db, s.userId, id);
  refresh();
}

/** Gera código de vinculação inbound (mostrado uma única vez ao usuário autenticado). */
export async function createWhatsAppLinkCode(): Promise<{ code?: string; expiresAt?: string; number?: string | null; error?: string }> {
  const s = await requireSession();
  const provider = await primaryWhatsAppFresh();
  if (!provider) return { error: "Canal WhatsApp não configurado nesta instalação." };
  if (!(await rateLimit(`wa-link:${s.userId}`, 5, 3600))) return { error: "Limite de códigos atingido. Tente em 1 hora." };
  const r = await createLinkCode(db, s.userId, s.workspace.id, provider.name);
  return { code: r.code, expiresAt: r.expiresAt.toISOString(), number: cachedSetting("whatsapp.public_number") || process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.trim() || null };
}

export async function updateWhatsAppPrivacy(form: FormData) {
  const s = await requireSession();
  const id = z.string().uuid().parse(form.get("id"));
  await db.asUser(s.userId, (q) =>
    q.query(
      "update channel_accounts set show_balances = $3, show_transactions = $4, show_documents = $5 where id = $1 and user_id = $2",
      [id, s.userId, form.get("show_balances") === "on", form.get("show_transactions") === "on", form.get("show_documents") === "on"],
    ),
  );
  refresh();
}

export async function disconnectGoogle(form: FormData) {
  const s = await requireSession();
  const cfg = googleConfig();
  const product = z.enum(["calendar", "contacts", "gmail", "drive"]).parse(form.get("product"));
  if (cfg) await revokeGoogle(db, cfg, s.userId, s.workspace.id, product);
  refresh();
}

export async function syncGoogleNow(): Promise<void> {
  const s = await requireSession();
  const cfg = googleConfig();
  if (!cfg) return;
  if (!(await rateLimit(`gsync:${s.userId}`, 6, 600))) return;
  await syncGoogleCalendar(db, cfg, s.userId, s.workspace.id);
  refresh();
}

// ---------------------------------------------------------------- MAIL-01: boletos sugeridos pelo Gmail

export async function scanGmailBillsAction(): Promise<ActionState> {
  const s = await requireSession();
  const cfg = googleConfig();
  if (!cfg) return { error: "Integração Google não configurada nesta instalação." };
  if (!(await rateLimit(`gmail-scan:${s.userId}`, 4, 600))) return { error: "Muitas verificações seguidas. Tente de novo em alguns minutos." };
  const ctx = actorContext(s);
  const r = await scanGmailForBills(db, cfg, { userId: s.userId, workspaceId: s.workspace.id, timezone: ctx.timezone, now: ctx.now });
  if (r.status === "not_connected") return { error: "Conecte o Gmail antes de verificar." };
  if (r.status === "forbidden") return { error: "Você não tem permissão para registrar contas neste workspace." };
  if (r.status === "error") return { error: r.message };
  refresh();
  return { ok: true, message: r.created ? `${r.created} boleto(s) sugerido(s) para sua revisão. Nada foi lançado.` : `Nenhum boleto novo em ${r.scanned} e-mail(s) recentes.` };
}

export async function confirmBillSuggestionAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = z.string().uuid().safeParse(form.get("id"));
  if (!id.success) return { error: "Sugestão inválida." };
  const rawAmount = String(form.get("amount") ?? "").trim();
  const amountCents = rawAmount ? toCents(rawAmount) : null;
  if (rawAmount && amountCents === null) return { error: "Valor inválido." };
  const dueOn = String(form.get("due_on") ?? "").trim() || null;
  const s = await requireSession();
  try {
    await db.asUser(s.userId, (q) => confirmBillSuggestion({ q, ctx: actorContext(s) }, id.data, { amountCents, dueOn, description: String(form.get("description") ?? "") || null }));
    refresh();
    return { ok: true, message: "Conta a pagar registrada como pendente. Nenhum pagamento foi feito." };
  } catch (e) {
    return { error: e instanceof DomainError ? e.message : "Não foi possível confirmar. Tente novamente." };
  }
}

export async function dismissBillSuggestionAction(form: FormData): Promise<void> {
  const id = z.string().uuid().parse(form.get("id"));
  const s = await requireSession();
  await db.asUser(s.userId, (q) => dismissBillSuggestion({ q, ctx: actorContext(s) }, id));
  refresh();
}

// ---------------------------------------------------------------- DRV-01: importar do Google Drive

/** Aceita o id do arquivo ou um link do Drive (`/file/d/<id>/` ou `?id=<id>`). */
function driveFileId(input: string): string | null {
  const v = input.trim();
  const m = v.match(/\/file\/d\/([A-Za-z0-9_-]{10,200})/) ?? v.match(/[?&]id=([A-Za-z0-9_-]{10,200})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,200}$/.test(v) ? v : null;
}

export async function importDriveFileAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await requireSession();
  const cfg = googleConfig();
  const storage = documentStorage();
  if (!cfg || !storage) return { error: "Integração Google ou armazenamento de documentos não configurado nesta instalação." };
  const fileId = driveFileId(String(form.get("file") ?? ""));
  if (!fileId) return { error: "Informe o link ou o identificador do arquivo no Drive." };
  if (!(await rateLimit(`drive-import:${s.userId}`, 20, 600))) return { error: "Muitas importações seguidas. Tente de novo em alguns minutos." };
  const r = await importDriveFile(db, cfg, { userId: s.userId, workspaceId: s.workspace.id }, fileId, storage.put, storage.remove);
  if (r.status === "not_connected") return { error: "Conecte o Google Drive antes de importar." };
  if (r.status === "rejected") return { error: r.reason };
  refresh();
  return { ok: true, message: r.status === "stored" ? `“${r.fileName}” guardado em Documentos (privado).` : `“${r.fileName}” já estava em Documentos.` };
}
