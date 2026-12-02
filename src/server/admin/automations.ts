import type { Database } from "@/lib/db/types";
import { DomainError } from "@/server/context";
import { attentionItems } from "./executive";
import { assertAdminPermission } from "./permissions";

/**
 * Automações administrativas do SaaS (V7 §17): gatilho → condições → ações. Separadas das automações privadas dos
 * clientes. Ações são só internas e seguras (registrar alerta, notificar a equipe administrativa no painel); nunca
 * cobram, suspendem ou enviam mensagens a clientes. Idempotência por (regra, chave do evento) — sem loops: uma
 * ação nunca gera um novo evento de gatilho.
 */
export const ADMIN_TRIGGERS = {
  "signup.created": "Novo cadastro",
  "trial.ending": "Teste termina em até 3 dias",
  "subscription.converted": "Assinatura paga confirmada",
  "payment.overdue": "Pagamento vencido",
  "subscription.cancelled": "Cancelamento",
  "integration.failure": "Falha de integração (central de atenção)",
  "queue.backlog": "Fila acumulada",
  "ai.cost_high": "Consumo de IA do dia acima do limite",
  "openfinance.sync_failed": "Sincronização bancária com falha",
} as const;
export type AdminTrigger = keyof typeof ADMIN_TRIGGERS;

export const ADMIN_ACTIONS = { notify_admins: "Avisar a equipe administrativa (notificação no painel)", log_alert: "Registrar na central de atenção" } as const;

export interface Condition { field: "count" | "usd"; op: "gte" | "lte"; value: number }
export interface RuleInput { id?: string; name: string; trigger: AdminTrigger; conditions: Condition[]; actions: (keyof typeof ADMIN_ACTIONS)[]; enabled: boolean }

export function validateRule(r: RuleInput): RuleInput {
  if (r.name.trim().length < 3) throw new DomainError("invalid", "Dê um nome com pelo menos 3 caracteres.");
  if (!(r.trigger in ADMIN_TRIGGERS)) throw new DomainError("invalid", "Gatilho desconhecido.");
  if (!r.actions.length || r.actions.some((a) => !(a in ADMIN_ACTIONS))) throw new DomainError("invalid", "Escolha ao menos uma ação válida.");
  if (r.conditions.length > 5) throw new DomainError("invalid", "No máximo 5 condições.");
  for (const c of r.conditions) {
    if (!["count", "usd"].includes(c.field) || !["gte", "lte"].includes(c.op) || !Number.isFinite(c.value) || c.value < 0) throw new DomainError("invalid", "Condição inválida.");
  }
  return { ...r, name: r.name.trim().slice(0, 80) };
}

export function conditionsMatch(conds: Condition[], facts: { count: number; usd: number }): boolean {
  return conds.every((c) => (c.op === "gte" ? facts[c.field] >= c.value : facts[c.field] <= c.value));
}

/** Fatos atuais por gatilho e chave do evento (dia) — a mesma regra nunca roda duas vezes para o mesmo evento. */
async function facts(db: Database, trigger: AdminTrigger, now: Date): Promise<{ key: string; count: number; usd: number }> {
  const day = now.toISOString().slice(0, 10);
  const one = async (sql: string) => (await db.asService((q) => q.query<{ n: number }>(sql, [now])))[0]?.n ?? 0;
  switch (trigger) {
    case "signup.created": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from profiles where created_at > $1::timestamptz - interval '1 day'"), usd: 0 };
    case "trial.ending": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from subscriptions where status = 'trialing' and trial_ends_at between $1 and $1::timestamptz + interval '3 days'"), usd: 0 };
    case "subscription.converted": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from payment_operations where kind = 'subscription' and status = 'paid' and created_at > $1::timestamptz - interval '1 day'"), usd: 0 };
    case "payment.overdue": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from subscriptions where status = 'past_due'"), usd: 0 };
    case "subscription.cancelled": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from billing_events where event_type ilike '%cancel%' and created_at > $1::timestamptz - interval '1 day'"), usd: 0 };
    case "queue.backlog": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from system_jobs where status = 'pending' and run_after < $1::timestamptz - interval '10 minutes'"), usd: 0 };
    case "openfinance.sync_failed": return { key: `${trigger}:${day}`, count: await one("select count(*)::int as n from bank_connections where status = 'error' and updated_at > $1::timestamptz - interval '1 day'"), usd: 0 };
    case "ai.cost_high": {
      const [r] = await db.asService((q) => q.query<{ usd: number; n: number }>("select coalesce(sum(estimated_cost_usd), 0)::float8 as usd, count(*)::int as n from ai_usage where created_at > $1::timestamptz - interval '1 day'", [now]));
      return { key: `${trigger}:${day}`, count: r.n, usd: r.usd };
    }
    case "integration.failure": return { key: `${trigger}:${day}`, count: (await attentionItems(db, now)).filter((a) => a.severity === "critical").length, usd: 0 };
  }
}

export async function runRule(db: Database, rule: { id: string; trigger: AdminTrigger; conditions: Condition[]; actions: string[]; name: string }, now: Date, simulate: boolean): Promise<{ status: string; detail: string }> {
  const f = await facts(db, rule.trigger, now);
  const matched = f.count > 0 && conditionsMatch(rule.conditions, f);
  const detail = `${ADMIN_TRIGGERS[rule.trigger]}: ${f.count} ocorrência(s)${rule.trigger === "ai.cost_high" ? `, US$ ${f.usd.toFixed(2)}` : ""}. ${matched ? "Condições atendidas." : "Condições não atendidas."}`;
  if (simulate) return { status: "simulated", detail: `${detail} (simulação: nada foi feito)` };
  if (!matched) return { status: "skipped", detail };
  return db.asService(async (q) => {
    const ins = await q.query("insert into admin_automation_runs (rule_id, event_key, status, detail) values ($1, $2, 'succeeded', $3) on conflict (rule_id, event_key) do nothing returning 1", [rule.id, f.key, detail]);
    if (!ins.length) return { status: "skipped", detail: "Já executada para este evento (idempotência)." };
    if (rule.actions.includes("log_alert")) {
      await q.query(
        `insert into admin_alert_states (alert_key, status, note) values ($1, 'open', $2)
         on conflict (alert_key) do update set status = 'open', note = excluded.note, updated_at = now()`,
        [`auto.${rule.id.slice(0, 8)}`, detail.slice(0, 500)],
      );
    }
    if (rule.actions.includes("notify_admins")) {
      await q.query(
        `insert into notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key)
         select w.id, a.user_id, 'admin_automation', $1, $2, '{dashboard}', $3
         from platform_admins a
         join lateral (select id from workspaces where created_by = a.user_id and kind = 'personal' and deleted_at is null order by created_at limit 1) w on true
         where a.status = 'active'
         on conflict (user_id, dedupe_key) do nothing`,
        [`Automação: ${rule.name}`.slice(0, 120), detail.slice(0, 500), `admin-auto:${rule.id}:${f.key}`],
      );
    }
    return { status: "succeeded", detail };
  });
}

export async function runAdminAutomations(db: Database, now = new Date()) {
  const rules = await db.asService((q) => q.query<{ id: string; trigger: AdminTrigger; conditions: Condition[]; actions: string[]; name: string }>(
    "select id, trigger, conditions, actions, name from admin_automation_rules where enabled",
  ));
  for (const r of rules) await runRule(db, r, now, false).catch(() => undefined);
}

export async function saveRule(db: Database, actorId: string, input: RuleInput): Promise<string> {
  await assertAdminPermission(db, actorId, "operations.manage");
  const r = validateRule(input);
  return db.asService(async (q) => {
    const [row] = r.id
      ? await q.query<{ id: string }>(
        "update admin_automation_rules set name = $2, trigger = $3, conditions = $4, actions = $5, enabled = $6, version = version + 1, updated_at = now() where id = $1 returning id",
        [r.id, r.name, r.trigger, JSON.stringify(r.conditions), JSON.stringify(r.actions), r.enabled])
      : await q.query<{ id: string }>(
        "insert into admin_automation_rules (name, trigger, conditions, actions, enabled, created_by) values ($1, $2, $3, $4, $5, $6) returning id",
        [r.name, r.trigger, JSON.stringify(r.conditions), JSON.stringify(r.actions), r.enabled, actorId]);
    if (!row) throw new DomainError("not_found", "Automação não encontrada.");
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.automation.saved', 'admin_automation', $2, $3)",
      [actorId, row.id, JSON.stringify({ trigger: r.trigger, enabled: r.enabled })]);
    return row.id;
  });
}

export async function listRules(db: Database) {
  return db.asService(async (q) => ({
    rules: await q.query<{ id: string; name: string; trigger: AdminTrigger; conditions: Condition[]; actions: string[]; enabled: boolean; version: number; updated_at: Date }>(
      "select id, name, trigger, conditions, actions, enabled, version, updated_at from admin_automation_rules order by created_at"),
    runs: await q.query<{ rule_id: string; status: string; detail: string | null; created_at: Date }>(
      "select rule_id, status, detail, created_at from admin_automation_runs order by created_at desc limit 30"),
  }));
}
