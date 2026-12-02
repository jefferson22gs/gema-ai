import type { Database } from "@/lib/db/types";
import { cancelExecution, confirmExecution, listPendingConfirmations } from "../ai/executor";
import type { AiModel } from "../ai/model";
import { handleUserMessage, type IncomingUserMessage } from "../ai/orchestrator";
import type { GoogleGateway } from "../integrations/google/types";
import { logWebhook, logWebhookInTransaction, markWebhook } from "../webhooks/log";
import { acceptsInbound } from './routing';
import { consumeLinkCode, extractLinkCode, type InboundLinkResult } from "./verification";
import { enqueue } from "../jobs/queue";
import { isEntitled } from "../billing/plans";
import type { InboundMessage, MessagingProvider } from "./types";
import { storeChannelDocument, type PutObject } from "../services/documents";
import { applyDeliveryStatuses, applyDeliveryStatusesInTransaction } from "./delivery-status";
import { looksLikeStatementFile } from "../finance/statement-import";
import { env } from "@/lib/env";
import { BRAND } from "@/lib/brand";
import { createApprovalLink } from "../services/approval-links";
import { isMenuRequest, menuText, resolveMenuChoice, staticMenuReply, welcomeAfterLink } from "./menu";

export interface IngestDeps {
  db: Database;
  provider: MessagingProvider;
  model: AiModel | null;
  modelFactory?: (name: string) => AiModel;
  google: GoogleGateway | null;
  now?: () => Date;
  /** Storage para documentos recebidos (WA-06). Sem ele, o documento é recusado com aviso (nada é perdido em silêncio). */
  putObject?: PutObject;
  removeObject?: (path: string) => Promise<void>;
}

export interface IngestOutcome {
  status: "rejected" | "ignored" | "processed" | "duplicate";
  reason?: string;
  replies: { to: string; text: string; delivered: boolean }[];
}

// HML-02: a resposta inteira precisa ser a confirmação ("sim, mas não envie" NÃO confirma). Só pontuação final é aceita.
/** Resposta única (por 24 h) a quem ainda não vinculou o número: só orientação, nenhum dado. */
export function unknownSenderReply(): string {
  const site = env.appUrl().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return [
    `Olá! Aqui é o ${BRAND.name}, ${BRAND.tagline.toLowerCase()}.`,
    `Para conversar comigo, crie sua conta em ${site} e, em Integrações → WhatsApp, toque em "Vincular pelo WhatsApp".`,
    "Depois é só me mandar mensagens por aqui. Por segurança, não acesso nenhum dado antes do vínculo.",
  ].join("\n");
}

const CONFIRM = /^(1|sim|s|confirmo|confirmar|ok|pode)[.!\s]*$/i;
const CANCEL = /^(2|n[aã]o|n|cancelar|cancela)[.!\s]*$/i;
/** Ids dos botões coincidem com as palavras aceitas no texto: clique, "1"/"2" ou digitação funcionam igual. */
const CONFIRM_BUTTONS = [
  { id: "confirmar", title: "✅ Confirmar" },
  { id: "cancelar", title: "Cancelar" },
];

interface Reply {
  text: string;
  /** true quando há ação aguardando confirmação: envia botões Confirmar/Cancelar. */
  confirm?: boolean;
}

interface ChannelOwner {
  user_id: string;
  workspace_id: string;
  timezone: string;
  assistant_name: string;
}

/**
 * Pipeline de entrada de canal:
 * 1) verifica assinatura/segredo (inválido => 401 + log); 2) replay protection por id;
 * 3) ignora mensagens do próprio bot; 4) resolve titular SOMENTE por channel_account verificada
 * (telefone isolado no payload não autentica ninguém); 5) dedupe por provider_message_id;
 * 6) confirmação/cancelamento de ações pendentes ou orquestração da IA; 7) resposta pelo mesmo canal.
 */
/** Processamento síncrono (aceite + processamento no mesmo request). Usado em testes e como fallback. */
export async function ingestWebhook(deps: IngestDeps, rawBody: string, headers: Headers): Promise<IngestOutcome> {
  const accepted = await verifyAndLog(deps, rawBody, headers);
  if (accepted.status !== "accepted") return { status: accepted.status, reason: accepted.reason, replies: [] };
  const replies: IngestOutcome["replies"] = [];
  for (const event of accepted.events) {
    const r = await processInboundEvent(deps, event);
    if (r) replies.push(r);
  }
  await markWebhook(deps.db, accepted.logId, replies.length ? "processed" : "ignored");
  return { status: replies.length ? "processed" : "ignored", replies };
}

/**
 * Aceite assíncrono (WA-05): verifica assinatura, registra, deduplica e ENFILEIRA um job por mensagem
 * (`whatsapp.inbound`, dedupe por provider+id). O webhook responde 2xx em milissegundos; o worker
 * processa com retry/backoff/dead-letter.
 */
/** Mensagens mais antigas que isso (pela data informada pelo provedor) não são processadas. */
export const MAX_EVENT_AGE_MS = 24 * 3600_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export async function acceptWebhook(deps: Pick<IngestDeps, "db" | "provider">, rawBody: string, headers: Headers): Promise<{ status: "rejected" | "ignored" | "duplicate" | "queued"; queued: number }> {
  const received = await deps.provider.receive(rawBody, headers);
  // Só o motor escolhido pode gerar respostas; recibos de envios antigos continuam válidos.
  if (received.verified && !acceptsInbound(deps.provider.name)) received.events = [];
  if (!received.verified) {
    await logWebhook(deps.db, { provider: deps.provider.name, providerEventId: null, signatureValid: false, status: "rejected", reason: received.reason });
    return { status: "rejected", queued: 0 };
  }
  // HML-02 #3: marcador, status de entrega e TODOS os jobs confirmam juntos; falha libera a reentrega.
  return deps.db.asService(async (q) => {
    const log = await logWebhookInTransaction(q, {
      provider: deps.provider.name, providerEventId: received.eventId ?? null, signatureValid: true,
      status: "received", reason: received.reason,
      payload: { count: received.events.length, types: received.events.map((e) => e.type) },
    });
    if (log.duplicate) return { status: "duplicate", queued: 0 };
    const delivered = await applyDeliveryStatusesInTransaction(q, deps.provider.name, received.statuses ?? []);
    let queued = 0;
    const now = Date.now();
    for (const event of received.events) {
      if (event.fromMe) continue;
      const age = now - event.timestamp.getTime();
      if (!Number.isFinite(age) || age > MAX_EVENT_AGE_MS || age < -MAX_CLOCK_SKEW_MS) continue;
      const r = await enqueue(q, "whatsapp.inbound", { provider: deps.provider.name, event: { ...event, timestamp: event.timestamp.toISOString() } }, {
        dedupeKey: `wa:${deps.provider.name}:${event.providerMessageId}`, maxAttempts: 4,
      });
      if (r.created) queued++;
    }
    await q.query("update provider_webhook_events set status = $2, processed_at = now() where id = $1", [log.id, queued || delivered ? "processed" : "ignored"]);
    return { status: queued ? "queued" : "ignored", queued };
  });
}

/** Processa um evento já verificado (worker da fila ou modo síncrono) e responde pelo canal. */
export async function processInboundEvent(deps: IngestDeps, event: InboundMessage): Promise<IngestOutcome["replies"][number] | null> {
  if (!acceptsInbound(deps.provider.name) || event.provider !== deps.provider.name) return null;
  const reply = await handleInbound(deps, event);
  if (!reply) return null;
  const sent = reply.confirm
    ? await deps.provider.sendInteractiveIfSupported(event.from, reply.text, CONFIRM_BUTTONS)
    : await deps.provider.sendText(event.from, reply.text);
  if (!sent.ok) {
    // HML-02 #4: a ferramenta já executou; reprocessar o evento repetiria a ação. Só o ENVIO da resposta pronta é
    // retentado, em job próprio com backoff e dead-letter (dedupe pela mensagem de origem: nunca duas respostas).
    await deps.db.asService((q) =>
      enqueue(q, "whatsapp.reply", { provider: deps.provider.name, to: event.from, text: reply.text, confirm: !!reply.confirm }, {
        dedupeKey: `wa-reply:${deps.provider.name}:${event.providerMessageId}`, maxAttempts: 5, runAfter: new Date(Date.now() + 30_000),
      }),
    );
  }
  return { to: event.from, text: reply.text, delivered: sent.ok };
}

/** Reenvio da resposta já gerada (job `whatsapp.reply`). Falha lança erro ⇒ a fila aplica backoff e dead-letter. */
export async function sendQueuedReply(provider: MessagingProvider, payload: { to: string; text: string; confirm: boolean }): Promise<void> {
  if (!acceptsInbound(provider.name)) return;
  const sent = payload.confirm
    ? await provider.sendInteractiveIfSupported(payload.to, payload.text, CONFIRM_BUTTONS)
    : await provider.sendText(payload.to, payload.text);
  if (!sent.ok) throw new Error(`envio da resposta falhou: ${sent.error ?? "erro do provedor"}`);
}

async function verifyAndLog(
  deps: Pick<IngestDeps, "db" | "provider">,
  rawBody: string,
  headers: Headers,
): Promise<{ status: "rejected" | "ignored" | "duplicate"; reason?: string } | { status: "accepted"; events: InboundMessage[]; logId: number | null; reason?: string }> {
  const received = await deps.provider.receive(rawBody, headers);
  // Só o motor escolhido pode gerar respostas; recibos de envios antigos continuam válidos.
  if (received.verified && !acceptsInbound(deps.provider.name)) received.events = [];
  if (!received.verified) {
    await logWebhook(deps.db, { provider: deps.provider.name, providerEventId: null, signatureValid: false, status: "rejected", reason: received.reason });
    return { status: "rejected", reason: received.reason };
  }
  // WA-08: status de entrega/leitura das mensagens enviadas (já verificado o webhook). Idempotente: só avança o estado.
  const delivered = received.statuses?.length ? await applyDeliveryStatuses(deps.db, deps.provider.name, received.statuses) : 0;
  const log = await logWebhook(deps.db, {
    provider: deps.provider.name,
    providerEventId: received.eventId ?? null,
    signatureValid: true,
    status: received.events.length || delivered ? "received" : "ignored",
    reason: received.reason,
    payload: { count: received.events.length, types: received.events.map((e) => e.type) },
  });
  if (log.duplicate) return { status: "duplicate" };
  if (!received.events.length) return { status: "ignored", reason: received.reason };
  return { status: "accepted", events: received.events, logId: log.id, reason: received.reason };
}

async function handleInbound(deps: IngestDeps, event: InboundMessage): Promise<Reply | null> {
  if (event.fromMe) return null; // anti-loop: nunca responde a si mesmo
  if (deps.provider.name === "dashboard") return null;

  // Vinculação inbound: mensagem com código "APP-1234-5678" (ou o legado "GEMA-…") gerado no painel comprova a posse do número.
  const linkCode = extractLinkCode(event.text);
  if (linkCode) {
    const r = await consumeLinkCode(deps.db, deps.provider.name, event.from, linkCode);
    const replies: Record<InboundLinkResult["status"], string> = {
      linked: "", // substituída pelas boas-vindas personalizadas abaixo
      invalid: "Código inválido ou já utilizado. Gere um novo em Integrações → WhatsApp no painel.",
      expired: "Este código expirou. Gere um novo em Integrações → WhatsApp no painel.",
      blocked: "Muitas tentativas a partir deste número. Tente novamente em 1 hora.",
      conflict: "Este número já está vinculado a outra conta App Assessor. Desvincule por lá antes de vincular aqui.",
    };
    if (r.status === "linked") {
      const owner = await resolveOwner(deps.db, deps.provider.name, event.from);
      const [p] = owner ? await deps.db.asService((q) => q.query<{ full_name: string | null }>("select full_name from profiles where id = $1", [owner.user_id])) : [];
      return { text: welcomeAfterLink(p?.full_name ?? null, env.appUrl()) };
    }
    return { text: replies[r.status] };
  }

  const owner = await resolveOwner(deps.db, deps.provider.name, event.from);
  if (!owner) {
    // Número desconhecido: NUNCA processa o pedido (nenhum dado, nenhuma ferramenta). No número único do sistema,
    // responde no máximo 1 vez a cada 24 h por remetente só com a orientação de cadastro e vínculo.
    const [hit] = await deps.db.asService((q) =>
      q.query<{ ok: boolean }>("select public.rate_limit_hit($1, $2, $3) as ok", [`wa-onboard:${deps.provider.name}:${event.from}`, 86_400, 1]),
    );
    if (!hit?.ok) return null;
    return { text: unknownSenderReply() };
  }
  const ctx = {
    userId: owner.user_id,
    workspaceId: owner.workspace_id,
    timezone: owner.timezone,
    now: deps.now?.() ?? new Date(),
    channel: "whatsapp" as const,
  };
  await deps.db.asService((q) =>
    q.query("update channel_accounts set last_inbound_at = $3 where provider = $1 and address = $2 and status = 'verified'", [deps.provider.name, event.from, ctx.now]),
  );
  // Entitlement no servidor: sem WhatsApp no plano (ou assinatura vencida) a mensagem não é processada pela IA.
  if (!(await deps.db.asService((q) => isEntitled(q, ctx.workspaceId, "whatsapp")))) {
    return { text: "O assistente pelo WhatsApp não está ativo no seu plano atual. Veja Assinatura no painel do App Assessor." };
  }

  let text = event.text?.trim() ?? "";
  // Modo da conversa (mesma que o orquestrador usaria). Fora do modo "ai", nenhuma resposta automática — nem o menu.
  const [conv] = await deps.db.asService((q) =>
    q.query<{ mode: string }>(
      "select mode from conversations where workspace_id = $1 and owner_id = $2 and channel = 'whatsapp' order by last_message_at desc nulls last limit 1",
      [ctx.workspaceId, ctx.userId],
    ),
  );
  const aiMode = (conv?.mode ?? "ai") === "ai";
  // Saudação/"menu" só abre o menu numa conversa JÁ existente; a 1ª mensagem segue para o assistente (cria a conversa).
  if (aiMode && conv && text && isMenuRequest(text)) {
    const [p] = await deps.db.asService((q) => q.query<{ full_name: string | null }>("select full_name from profiles where id = $1", [owner.user_id]));
    return { text: menuText(p?.full_name ?? null) };
  }
  // Revisão HML-02 (#6b): com atendente humano (ou pausado), "sim/1" é resposta ao atendente, não aprovação de ação
  // pendente da IA. Só o modo "ai" deixa o canal confirmar; nos outros a mensagem segue o fluxo normal (que suprime).
  const confirmByChannel = aiMode && Boolean(text) && (CONFIRM.test(text) || CANCEL.test(text));
  if (confirmByChannel) {
    const pending = await listPendingConfirmations({ db: deps.db, ctx }, { channel: "whatsapp" });
    if (pending.length) {
      if (CANCEL.test(text)) {
        for (const p of pending) await cancelExecution({ db: deps.db, ctx, google: deps.google }, p.id);
        return { text: "Ok, cancelei as ações pendentes. Nada foi executado." };
      }
      const results = [];
      for (const p of pending) results.push(await confirmExecution({ db: deps.db, ctx, google: deps.google }, p.id));
      return {
        text: results.map((r) => `${r.status === "succeeded" ? "✓" : r.status === "awaiting_confirmation" ? "⏸" : "✗"} ${r.message}`).join("\n"),
        confirm: results.some((r) => r.status === "awaiting_confirmation"),
      };
    }
  }

  // Menu numérico: só chega aqui se NÃO havia pendência a confirmar (aí "1/2" teria confirmado/cancelado acima).
  const choice = aiMode && text ? resolveMenuChoice(text) : null;
  if (choice && !choice.request) return { text: staticMenuReply(choice, env.appUrl()) };
  if (choice?.request) text = choice.request; // o item vira pedido natural: mesmos agentes, ferramentas e privacidade

  // WA-06: PDF/TXT enviado vira documento privado do titular no cofre (imagem continua indo à IA: foto de recibo).
  if (event.type === "document") {
    if (!deps.putObject || !deps.removeObject || !deps.provider.downloadMedia) return { text: "Recebi o arquivo, mas o armazenamento de documentos não está configurado. Envie pelo painel em Documentos." };
    const m = await deps.provider.downloadMedia(event);
    if (!m) return { text: "Não consegui baixar o arquivo enviado. Pode tentar novamente?" };
    const stored = await storeChannelDocument(
      deps.db, { userId: ctx.userId, workspaceId: ctx.workspaceId },
      { fileName: event.fileName ?? "documento", declaredMime: m.mimeType.split(";")[0], bytes: new Uint8Array(Buffer.from(m.base64, "base64")), sourceMessageId: event.providerMessageId, source: "whatsapp" },
      deps.putObject,
      deps.removeObject,
    );
    if (stored.status === "rejected") return { text: `Não guardei o arquivo: ${stored.reason}` };
    if (stored.status === "duplicate") return null; // reentrega do provedor: já respondido
    const base = `📄 Guardei "${stored.fileName}" em Documentos (privado). Para achar depois: "procura ${stored.fileName.replace(/\.[a-z0-9]+$/i, "")}".`;
    // Extrato (CSV/OFX): nada é lançado pelo WhatsApp; o titular confere a prévia no painel antes de importar.
    if (looksLikeStatementFile(stored.fileName)) {
      return { text: `${base}\nParece um extrato. Para lançar, confira a prévia e confirme: ${env.appUrl().replace(/\/+$/, "")}/app/financas/importar?documento=${stored.id}` };
    }
    return { text: base };
  }

  let media: { mimeType: string; base64: string } | undefined;
  if ((event.type === "audio" || event.type === "image") && deps.provider.downloadMedia) {
    const m = await deps.provider.downloadMedia(event);
    if (!m) return { text: "Não consegui baixar o arquivo enviado. Pode tentar novamente ou escrever o pedido?" };
    media = { mimeType: m.mimeType, base64: m.base64 };
  }
  if (!text && !media) return null;

  try {
    const result = await handleUserMessage(
      { db: deps.db, ctx, model: deps.model, modelFactory: deps.modelFactory, google: deps.google, assistantName: owner.assistant_name },
      { text: text || undefined, media, provider: channelProvider(deps.provider.name), providerMessageId: event.providerMessageId },
    );
    if (result.duplicate) return null; // já respondido anteriormente
    if (result.suppressed) return null; // atendimento humano, pausado ou sugestão de copiloto: nada é enviado
    // V5 §3: operação sensível vira link de aprovação no app (o "sim" do canal não vale para ela).
    const appApprovals = result.outcomes.filter((o) => o.status === "awaiting_confirmation" && (o.data as { requiresAppApproval?: boolean } | undefined)?.requiresAppApproval && o.executionId);
    const links: string[] = [];
    for (const o of appApprovals) {
      const { token } = await createApprovalLink(deps.db, ctx, o.executionId!, ctx.now);
      links.push(`${env.appUrl().replace(/\/+$/, "")}/app/aprovar/${token}`);
    }
    const channelConfirm = result.outcomes.some((o) => o.status === "awaiting_confirmation" && !appApprovals.includes(o));
    const linkText = links.length
      ? `\n\n🔒 Por segurança, aprove no app (vale 15 min, uso único):\n${links.join("\n")}`
      : "";
    return { text: result.reply + linkText, confirm: channelConfirm };
  } catch (e) {
    return { text: e instanceof Error && /mídia|grande|vazia|áudio estão desativadas/.test(e.message) ? e.message : "Não consegui processar sua mensagem agora." };
  }
}

/** Provedor gravado na mensagem (base do dedupe por provider + provider_message_id). */
function channelProvider(name: MessagingProvider["name"]): IncomingUserMessage["provider"] {
  return name;
}

async function resolveOwner(db: Database, provider: string, address: string): Promise<ChannelOwner | null> {
  const rows = await db.asService((q) =>
    q.query<ChannelOwner>(
      `select c.user_id, c.workspace_id, p.timezone, p.assistant_name
       from channel_accounts c
       join profiles p on p.id = c.user_id
       join workspace_members m on m.workspace_id = c.workspace_id and m.user_id = c.user_id
       where c.provider = $1 and c.address = $2 and c.status = 'verified'`,
      [provider, address],
    ),
  );
  return rows[0] ?? null;
}
