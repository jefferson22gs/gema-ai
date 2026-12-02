"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdminPermission } from "@/server/session";

export interface CostFormState {
  ok?: string;
  error?: string;
}

const num = (min: number, max: number) => z.preprocess((v) => Number(String(v ?? "").trim().replace(",", ".")), z.number().min(min).max(max));
const schema = z.object({
  usd_brl: num(0.01, 100),
  per_email: num(0, 1000),
  per_whatsapp: num(0, 1000),
  per_bank: num(0, 100000),
  per_gb: num(0, 100000),
  fixed: num(0, 1000000),
  fee_pct: num(0, 100),
  fee_fixed: num(0, 100000),
  min_margin: num(-100, 100),
  max_ai_share: num(0, 100),
  note: z.string().max(300).optional(),
});

/** Grava nova configuração (histórico preservado: cada versão é uma linha) e audita. Valores em reais na tela. */
export async function saveCostRatesAction(_: CostFormState, form: FormData): Promise<CostFormState> {
  const s = await requireAdminPermission("billing.manage");
  const parsed = schema.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) return { error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  const v = parsed.data;
  const c = (reais: number) => Math.round(reais * 10000) / 100; // reais → centavos com 2 casas
  await db.asService(async (q) => {
    const [row] = await q.query<{ id: number }>(
      `insert into provider_cost_rates (usd_brl_cents, per_email_cents, per_whatsapp_message_cents, per_bank_connection_month_cents,
         per_gb_storage_month_cents, fixed_per_workspace_month_cents, payment_fee_pct, payment_fee_fixed_cents, min_margin_pct, max_ai_share_pct, note, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
      [Math.round(v.usd_brl * 100), c(v.per_email), c(v.per_whatsapp), c(v.per_bank), c(v.per_gb), c(v.fixed), v.fee_pct, c(v.fee_fixed),
        v.min_margin, v.max_ai_share, v.note?.trim() || null, s.userId],
    );
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.cost_rates.saved', 'provider_cost_rates', $2, $3)",
      [s.userId, String(row.id), JSON.stringify(v)]);
  });
  refresh();
  return { ok: "Custos atualizados. Os cálculos passam a usar esta versão." };
}
