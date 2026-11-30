import { db } from "@/lib/db";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { json, rateLimit } from "@/server/http";
import { buildAccountExport } from "@/server/services/account-export";
import { getSession } from "@/server/session";

/**
 * Portabilidade (LGPD): exporta em JSON todos os dados pessoais do titular (tabelas descobertas pelo catálogo,
 * sem segredos) + links temporários (1 h) para baixar cada arquivo enviado. Auditado.
 */
export async function GET() {
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await rateLimit(`export:${s.userId}`, 3, 3600))) return json({ error: "Limite de exportações por hora atingido." }, 429);
  const data = await db.asService(async (q) => {
    const out = await buildAccountExport(q, s.userId);
    await q.query(
      "insert into audit_logs (workspace_id, actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, $2, 'user', 'account.exported', 'user', $3, $4)",
      [s.workspace.id, s.userId, s.userId, JSON.stringify({ tables: Object.keys(out.counts).length, files: out.files.length })],
    );
    return out;
  });
  const storage = createSupabaseAdminClient();
  const files = await Promise.all(data.files.map(async (f) => {
    if (!storage) return { id: f.id, file_name: f.file_name, size_bytes: f.size_bytes, download_url: null, note: "Armazenamento não configurado." };
    const signed = await storage.storage.from("documents").createSignedUrl(f.storage_path, 3600, { download: f.file_name });
    return { id: f.id, file_name: f.file_name, size_bytes: f.size_bytes, download_url: signed.data?.signedUrl ?? null };
  }));
  return new Response(JSON.stringify({ ...data, files }, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="gema-ai-meus-dados-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
