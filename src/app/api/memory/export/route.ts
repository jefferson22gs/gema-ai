import { db } from "@/lib/db";
import { auditAsUser } from "@/server/context";
import { json, rateLimit } from "@/server/http";
import { exportMemories } from "@/server/services/memories";
import { actorContext, getSession } from "@/server/session";

/** Exporta as memórias do titular neste workspace (JSON). LGPD: portabilidade. */
export async function GET() {
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await rateLimit(`memory-export:${s.userId}`, 10, 3600))) return json({ error: "Muitas exportações. Aguarde alguns minutos." }, 429);
  const ctx = actorContext(s);
  const data = await db.asUser(s.userId, async (q) => {
    const rows = await exportMemories({ q, ctx });
    await auditAsUser(q, { workspaceId: ctx.workspaceId, action: "memory.exported", metadata: { count: rows.length } });
    return rows;
  });
  return new Response(JSON.stringify({ exportado_em: new Date().toISOString(), workspace: s.workspace.name, memorias: data }, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="memorias-gema.json"', "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
