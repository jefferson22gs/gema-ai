import { db } from "@/lib/db";
import { isEnabled } from "@/server/admin/control";
import { getSpeechSynthesizer } from "@/server/ai/speech";
import { checkAiLimits, recordAiUsage } from "@/server/ai/orchestrator";
import { json, rateLimit } from "@/server/http";
import { actorContext, getSession } from "@/server/session";

/**
 * AI-08: áudio (WAV) da resposta JÁ DADA pelo assistente. Lê a mensagem sob RLS (só quem vê a conversa), aceita só
 * respostas do assistente e fala exatamente aquele texto. Entra no limite e no custo de IA. Nada é gravado.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/ai/speech/[messageId]">) {
  const { messageId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return json({ error: "Mensagem inválida." }, 400);
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await isEnabled(db, "feature.audio"))) return json({ error: "Áudio desativado pela administração." }, 503);
  const tts = getSpeechSynthesizer();
  if (!tts) return json({ error: "Resposta em áudio não configurada (Gemini)." }, 503);
  if (!(await rateLimit(`tts:${s.userId}`, 30, 3600))) return json({ error: "Muitos áudios seguidos. Aguarde alguns minutos." }, 429);
  const actor = actorContext(s);
  const [msg] = await db.asUser(s.userId, (q) => q.query<{ content: string; role: string }>(
    "select content, role from messages where id = $1 and workspace_id = $2", [messageId, actor.workspaceId],
  ));
  if (!msg) return json({ error: "Mensagem não encontrada." }, 404);
  if (msg.role !== "assistant") return json({ error: "Só respostas do assistente podem virar áudio." }, 422);
  const limit = await checkAiLimits(db, actor.workspaceId);
  if (limit) return json({ error: limit }, 429);
  const started = Date.now();
  try {
    const { wav } = await tts.synthesize(msg.content);
    await recordAiUsage(db, actor, { model: tts.model, operation: "speech", latencyMs: Date.now() - started, succeeded: true });
    return new Response(new Uint8Array(wav), {
      headers: { "content-type": "audio/wav", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch {
    await recordAiUsage(db, actor, { model: tts.model, operation: "speech", latencyMs: Date.now() - started, succeeded: false }).catch((e) => console.error("[tts] uso", e instanceof Error ? e.message : e));
    return json({ error: "Não foi possível gerar o áudio agora." }, 502);
  }
}
