import { db } from "@/lib/db";
import { errorResponse, json, rateLimit } from "@/server/http";
import { globalSearch } from "@/server/services/search";
import { actorContext, getSession } from "@/server/session";

/** GET /api/search?q= — busca global sob RLS do usuário (GEMA Command). */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return json({ error: "Não autenticado." }, 401);
  if (!(await rateLimit(`search:${s.userId}`, 120, 60))) return json({ error: "Muitas buscas. Aguarde um instante." }, 429);
  const term = new URL(req.url).searchParams.get("q") ?? "";
  try {
    const hits = await db.asUser(s.userId, (q) => globalSearch({ q, ctx: actorContext(s) }, term));
    return json({ hits }, 200);
  } catch (e) {
    return errorResponse(e);
  }
}
