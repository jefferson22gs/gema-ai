import type { Database, Queryable } from "@/lib/db/types";
import type { DeliveryState, DeliveryStatusUpdate } from "./types";

/**
 * WA-08: aplica o status informado pelo provedor (entregue, lida, falhou) às entregas de avisos já registradas.
 * Ordem só avança: accepted → delivered → read. Um "delivered" atrasado nunca rebaixa um "read"; "failed" só vale
 * enquanto a mensagem não foi entregue (o provedor às vezes reenvia eventos fora de ordem).
 * Só toca linhas do MESMO provedor e do id de mensagem que ele informou.
 */
const RANK: Record<DeliveryState, number> = { accepted: 1, delivered: 2, read: 3, failed: 0 };

export async function applyDeliveryStatuses(db: Database, provider: string, updates: DeliveryStatusUpdate[]): Promise<number> {
  return db.asService((q) => applyDeliveryStatusesInTransaction(q, provider, updates));
}

export async function applyDeliveryStatusesInTransaction(q: Queryable, provider: string, updates: DeliveryStatusUpdate[]): Promise<number> {
  if (!updates.length) return 0;
  // Último estado mais avançado por mensagem (um lote pode trazer delivered e read juntos).
  const best = new Map<string, DeliveryStatusUpdate>();
  for (const u of updates) {
    if (!u.providerMessageId || !(u.state in RANK)) continue;
    const cur = best.get(u.providerMessageId);
    if (!cur || (u.state !== "failed" && RANK[u.state] > RANK[cur.state])) best.set(u.providerMessageId, u);
  }
  let changed = 0;
    for (const u of best.values()) {
      const rows = u.state === "failed"
        ? await q.query(
            `update notification_deliveries set status = 'failed', error = left($3, 200), updated_at = now()
             where provider = $1 and provider_message_id = $2 and status in ('queued', 'accepted') returning id`,
            [provider, u.providerMessageId, u.error ?? "falha informada pelo provedor"],
          )
        : await q.query(
            `update notification_deliveries set status = $3, updated_at = now()
             where provider = $1 and provider_message_id = $2
               and (case status when 'read' then 3 when 'delivered' then 2 when 'accepted' then 1 when 'queued' then 1 else 0 end) < $4
               and status not in ('bounced')
             returning id`,
            [provider, u.providerMessageId, u.state, RANK[u.state]],
          );
      changed += rows.length;
    }
  return changed;
}
