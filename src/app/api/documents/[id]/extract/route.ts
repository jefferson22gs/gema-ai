import { db } from "@/lib/db";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getExtractor } from "@/server/ai/extraction";
import { checkAiLimits, recordAiUsage } from "@/server/ai/orchestrator";
import { isEnabled } from "@/server/admin/control";
import { json, rateLimit, sameOrigin } from "@/server/http";
import { getDocument } from "@/server/services/documents";
import { actorContext, getSession } from "@/server/session";

/** Extrai dados do comprovante e grava como "pending_review" (o usuário revisa antes de lançar). */
export async function POST(req: Request, ctx: RouteContext<"/api/documents/[id]/extract">) {
  if (!sameOrigin(req)) return json({ error: "Origem inválida." }, 403);
  const { id } = await ctx.params;
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await isEnabled(db, "feature.document_extraction"))) return json({ error: "Extração de documentos desativada pela administração." }, 503);
  const extractor = getExtractor();
  if (!extractor) return json({ error: "Extração indisponível: Gemini não configurado." }, 503);
  const storage = createSupabaseAdminClient();
  if (!storage) return json({ error: "Armazenamento não configurado." }, 503);
  if (!(await rateLimit(`extract:${s.userId}`, 10, 600))) return json({ error: "Muitas extrações. Aguarde." }, 429);

  const actor = actorContext(s);
  // Extração também consome IA: respeita limite do plano e teto global, e entra no custo (ai_usage).
  const limit = await checkAiLimits(db, actor.workspaceId);
  if (limit) return json({ error: limit }, 429);
  const doc = await db.asUser(s.userId, (q) => getDocument({ q, ctx: actor }, id));
  if (!doc) return json({ error: "Documento não encontrado." }, 404);
  // Ler um documento compartilhado não autoriza alterar o estado nem consumir IA.
  const [access] = await db.asUser(s.userId, (q) => q.query<{ allowed: boolean }>(
    "select app.can($2, 'documents', 'write') and app.can_write(workspace_id, visibility, owner_id) as allowed from documents where id = $1 and workspace_id = $2 and deleted_at is null",
    [id, actor.workspaceId],
  ));
  if (!access?.allowed) return json({ error: "Sem permissão para extrair este documento." }, 403);
  if (doc.mime_type === "text/plain") return json({ error: "Extração disponível para PDF e imagens." }, 422);

  const file = await storage.storage.from("documents").download(doc.storage_path);
  if (file.error || !file.data) return json({ error: "Falha ao ler o arquivo." }, 502);
  const base64 = Buffer.from(await file.data.arrayBuffer()).toString("base64");

  await db.asService((q) => q.query("update documents set status = 'extracting' where id = $1", [id]));
  const started = Date.now();
  try {
    const { usage, ...result } = await extractor.extract({ mimeType: doc.mime_type, base64 });
    await recordAiUsage(db, actor, { model: extractor.model, operation: "extraction", usage, latencyMs: Date.now() - started, succeeded: true });
    await db.asService(async (q) => {
      await q.query(
        "insert into document_extractions (document_id, workspace_id, owner_id, model, extracted, confidence) values ($1, $2, $3, $4, $5, $6)",
        [id, actor.workspaceId, doc.owner_id, extractor.model, JSON.stringify(result), result.confidence],
      );
      await q.query("update documents set status = 'extracted' where id = $1", [id]);
    });
    return json({ extraction: result, review: "pending_review" });
  } catch {
    await recordAiUsage(db, actor, { model: extractor.model, operation: "extraction", latencyMs: Date.now() - started, succeeded: false }).catch((e) => console.error("[extract] falha ao registrar uso", e instanceof Error ? e.message : e));
    await db.asService((q) => q.query("update documents set status = 'failed' where id = $1", [id]));
    return json({ error: "Não foi possível extrair dados deste documento." }, 502);
  }
}
