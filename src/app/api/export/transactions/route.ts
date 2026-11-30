import { db } from "@/lib/db";
import { auditAsUser, DomainError } from "@/server/context";
import { errorResponse, json, rateLimit } from "@/server/http";
import { listTransactions, transactionsToCsv } from "@/server/services/finance";
import { actorContext, getSession } from "@/server/session";

const MAX_ROWS = 500;

/** GET /api/export/transactions — CSV dos lançamentos visíveis (RLS), exige permissão reports.export. */
export async function GET() {
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await rateLimit(`export-tx:${s.userId}`, 30, 3600))) return json({ error: "Muitas exportações. Aguarde alguns minutos." }, 429);
  const ctx = actorContext(s);
  try {
    const { csv, truncated } = await db.asUser(s.userId, async (q) => {
      const [{ allowed }] = await q.query<{ allowed: boolean }>("select app.can($1, 'reports', 'export') as allowed", [ctx.workspaceId]);
      if (!allowed) throw new DomainError("forbidden", "Sem permissão para exportar relatórios neste workspace.");
      // Busca um a mais para saber se cortou, e avisa no cabeçalho em vez de truncar em silêncio.
      const rows = await listTransactions({ q, ctx }, { limit: MAX_ROWS + 1 });
      const cut = rows.length > MAX_ROWS;
      const out = rows.slice(0, MAX_ROWS);
      await auditAsUser(q, { workspaceId: ctx.workspaceId, action: "transactions.exported", metadata: { rows: out.length, truncated: cut } });
      return { csv: transactionsToCsv(out), truncated: cut };
    });
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="lancamentos-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-export-truncated": truncated ? `true; max=${MAX_ROWS}` : "false",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
