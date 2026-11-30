import { z } from "zod";
import type { Database } from "@/lib/db/types";
import { DomainError } from "../context";

/**
 * Inscrições Web Push (UX-06). A tabela é só do servidor: o cliente envia a inscrição do navegador e o servidor
 * valida (endpoint HTTPS de serviço de push conhecido, chaves base64url) antes de gravar para o usuário da sessão.
 */
const PUSH_HOSTS = [/\.googleapis\.com$/, /\.mozilla\.com$/, /\.mozaws\.net$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^wns2-.+\.notify\.windows\.com$/];
const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/);

export const subscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && PUSH_HOSTS.some((h) => h.test(url.hostname));
    } catch {
      return false;
    }
  }, "Serviço de push não reconhecido."),
  keys: z.object({ p256dh: b64url.min(80).max(120), auth: b64url.min(16).max(40) }),
});

export async function saveSubscription(db: Database, userId: string, raw: unknown, userAgent: string | null) {
  const parsed = subscriptionSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError("invalid", parsed.error.issues[0]?.message ?? "Inscrição inválida.");
  const s = parsed.data;
  await db.asService(async (q) => {
    // O mesmo endpoint de outro usuário (aparelho trocou de dono) passa a ser deste usuário.
    await q.query(
      `insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) values ($1, $2, $3, $4, $5)
       on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`,
      [userId, s.endpoint, s.keys.p256dh, s.keys.auth, userAgent?.slice(0, 200) ?? null],
    );
    const [{ n }] = await q.query<{ n: number }>("select count(*)::int as n from push_subscriptions where user_id = $1", [userId]);
    // Limite de aparelhos por usuário: remove os mais antigos.
    if (n > 10) await q.query("delete from push_subscriptions where id in (select id from push_subscriptions where user_id = $1 order by created_at asc limit $2)", [userId, n - 10]);
  });
}

export async function removeSubscription(db: Database, userId: string, endpoint: string) {
  const rows = await db.asService((q) => q.query("delete from push_subscriptions where user_id = $1 and endpoint = $2 returning id", [userId, endpoint]));
  return rows.length > 0;
}

export async function listDevices(db: Database, userId: string) {
  return db.asService((q) => q.query<{ id: string; user_agent: string | null; created_at: Date }>(
    "select id, user_agent, created_at from push_subscriptions where user_id = $1 order by created_at desc", [userId],
  ));
}
