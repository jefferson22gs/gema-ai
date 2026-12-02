"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { AGENTS } from "@/server/ai/agents";
import { requireAdminPermission } from "@/server/session";

export interface RouteFormState {
  ok?: string;
  error?: string;
}

const schema = z.object({
  agent: z.string().refine((a) => a === "*" || AGENTS.some((x) => x.key === a), "Agente inválido."),
  task_kind: z.enum(["*", "chat", "multimodal", "copilot", "extraction", "summary"]),
  model: z.string().regex(/^[a-z0-9][a-z0-9.\-]{2,60}$/, "Nome de modelo inválido."),
  input_price_per_mtok: z.number().min(0).max(1000).nullable(),
  output_price_per_mtok: z.number().min(0).max(1000).nullable(),
  active: z.boolean(),
});

const price = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim().replace(",", ".");
  return s === "" ? null : Number(s);
};

export async function saveRouteAction(_: RouteFormState, form: FormData): Promise<RouteFormState> {
  const s = await requireAdminPermission("ai.manage");
  const parsed = schema.safeParse({
    agent: String(form.get("agent") ?? ""), task_kind: String(form.get("task_kind") ?? ""), model: String(form.get("model") ?? "").trim(),
    input_price_per_mtok: price(form.get("in")), output_price_per_mtok: price(form.get("out")), active: form.get("active") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join("; ") };
  const r = parsed.data;
  await db.asService(async (q) => {
    await q.query(
      `insert into ai_model_routes (agent, task_kind, model, input_price_per_mtok, output_price_per_mtok, active, updated_by, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (agent, task_kind) do update set model = excluded.model, input_price_per_mtok = excluded.input_price_per_mtok,
         output_price_per_mtok = excluded.output_price_per_mtok, active = excluded.active, updated_by = excluded.updated_by, updated_at = now()`,
      [r.agent, r.task_kind, r.model, r.input_price_per_mtok, r.output_price_per_mtok, r.active, s.userId],
    );
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.ai_route.saved', 'ai_model_route', $2, $3)",
      [s.userId, `${r.agent}/${r.task_kind}`, JSON.stringify(r)]);
  });
  refresh();
  return { ok: `Rota ${r.agent}/${r.task_kind} → ${r.model} salva.` };
}
