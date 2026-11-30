import type { Database } from "@/lib/db/types";

/**
 * HML-02 #7: drena `storage_deletions` (preenchida por trigger em todo delete físico de `documents`, inclusive em
 * cascata de workspace/conta). Remove o objeto no bucket; falha fica registrada e é retentada no próximo ciclo.
 * Remoção de objeto inexistente conta como sucesso (idempotente). Roda só como job de sistema (service role).
 */
export async function drainStorageDeletions(
  db: Database,
  remove: (path: string) => Promise<void>,
  limit = 100,
): Promise<{ removed: number; failed: number }> {
  const batch = await db.asService((q) =>
    q.query<{ id: number; path: string }>(
      "select id, path from storage_deletions where done_at is null and attempts < 10 order by created_at limit $1", [Math.min(Math.max(limit, 1), 500)],
    ),
  );
  let removed = 0;
  let failed = 0;
  for (const item of batch) {
    try {
      await remove(item.path);
      await db.asService((q) => q.query("update storage_deletions set done_at = now(), last_error = null where id = $1", [item.id]));
      removed++;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : "erro ao remover").slice(0, 300);
      await db.asService((q) => q.query("update storage_deletions set attempts = attempts + 1, last_error = $2 where id = $1", [item.id, msg]));
      failed++;
    }
  }
  return { removed, failed };
}
