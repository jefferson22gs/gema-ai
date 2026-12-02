import "server-only";
import { db, isDatabaseConfigured } from "@/lib/db";
import { countSiteEvent, type SiteEvent } from "./growth";

/**
 * Contagem anônima do funil feita no SERVIDOR durante a renderização: nenhum script de rastreamento, cookie de
 * analytics, IP ou identificador. Falha nunca afeta a página. Robôs conhecidos não contam.
 */
const BOT = /bot|crawl|spider|slurp|preview|lighthouse|headless|playwright|curl|wget/i;

export async function trackServer(event: SiteEvent, path: string, userAgent: string | null) {
  if (!isDatabaseConfigured() || (userAgent && BOT.test(userAgent))) return;
  try {
    await db.asService((q) => countSiteEvent(q, event, path));
  } catch {
    // contagem é opcional
  }
}
