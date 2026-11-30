import type { Database, Queryable } from "@/lib/db/types";
import { localDateString } from "@/lib/time";
import { requireEntitlement, requireUnderLimit } from "../billing/plans";
import { DomainError, type ServiceDeps } from "../context";
import {
  ACTION_LABELS, DefinitionError, evaluateConditions, parseDefinition, renderTemplate,
  type Action, type RuleDefinition, type TriggerType,
} from "./dsl";
import { collectEvents, nextFlowRun, type TriggerEvent } from "./triggers";

/**
 * Motor genérico de regras (AUT-02) em paralelo ao motor de modelos (engine.ts):
 *  - definição JSON validada (dsl.ts), versionada (cada edição = nova versão imutável);
 *  - execução registra a versão usada; idempotência por (regra, evento) via unique (flow_id, event_key);
 *  - anti-loop: limite de execuções por hora/dia, a regra não dispara sobre recursos que ela mesma criou,
 *    e encadeamento entre regras limitado a MAX_DEPTH;
 *  - simulação (dry-run) usa o MESMO planejador, mas não grava nada.
 */
export const MAX_DEPTH = 3;
/** Janela máxima de eventos incrementais (transações criadas) olhada por varredura. */
const EVENT_WINDOW_MS = 24 * 3_600_000;

export interface FlowRow {
  id: string;
  workspace_id: string;
  owner_id: string;
  name: string;
  enabled: boolean;
  current_version: number;
  trigger_type: TriggerType;
  next_run_at: Date | null;
  last_run_at: Date | null;
  created_at: Date;
}

const FLOW_COLS = "id, workspace_id, owner_id, name, enabled, current_version, trigger_type, next_run_at, last_run_at, created_at";

function toDomain(e: unknown): never {
  if (e instanceof DefinitionError) throw new DomainError("invalid", e.message, e.issues);
  throw e;
}

function validate(input: unknown): RuleDefinition {
  try {
    return parseDefinition(input);
  } catch (e) {
    return toDomain(e);
  }
}

// ---------------------------------------------------------------- CRUD (sob RLS, db.asUser)

export async function createFlow(deps: ServiceDeps, input: unknown): Promise<{ id: string; version: number }> {
  const def = validate(input);
  const { q, ctx } = deps;
  await requireEntitlement(q, ctx.workspaceId, "automations", "Automações");
  const [c] = await q.query<{ n: number }>(
    `select ((select count(*) from automation_rules where workspace_id = $1 and enabled)
           + (select count(*) from automation_flows where workspace_id = $1 and enabled))::int as n`,
    [ctx.workspaceId],
  );
  await requireUnderLimit(q, ctx.workspaceId, "automations", c.n, "automações ativas");
  const [row] = await q.query<{ id: string }>(
    // created_at = relógio do contexto: é o início da janela de eventos (a regra não reage ao passado).
    `insert into automation_flows (workspace_id, owner_id, name, trigger_type, current_version, next_run_at, created_at)
     values ($1, $2, $3, $4, 1, $5, $6) returning id`,
    [ctx.workspaceId, ctx.userId, def.name, def.trigger.type, nextFlowRun(def.trigger, ctx.timezone, ctx.now), ctx.now],
  );
  await q.query(
    "insert into automation_flow_versions (flow_id, workspace_id, version, definition, created_by) values ($1, $2, 1, $3, $4)",
    [row.id, ctx.workspaceId, JSON.stringify(def), ctx.userId],
  );
  return { id: row.id, version: 1 };
}

async function ownFlow({ q, ctx }: ServiceDeps, id: string): Promise<FlowRow> {
  const [f] = await q.query<FlowRow>(`select ${FLOW_COLS} from automation_flows where id = $1 and workspace_id = $2 and owner_id = $3`, [id, ctx.workspaceId, ctx.userId]);
  if (!f) throw new DomainError("not_found", "Regra não encontrada.");
  return f;
}

/** Edição: cria a versão N+1 (as anteriores ficam preservadas) e passa a usá-la. */
export async function updateFlow(deps: ServiceDeps, id: string, input: unknown): Promise<{ version: number }> {
  const def = validate(input);
  const f = await ownFlow(deps, id);
  const [{ v }] = await deps.q.query<{ v: number }>("select coalesce(max(version), 0)::int as v from automation_flow_versions where flow_id = $1", [f.id]);
  const version = v + 1;
  await deps.q.query(
    "insert into automation_flow_versions (flow_id, workspace_id, version, definition, created_by) values ($1, $2, $3, $4, $5)",
    [f.id, f.workspace_id, version, JSON.stringify(def), deps.ctx.userId],
  );
  await deps.q.query(
    "update automation_flows set name = $2, trigger_type = $3, current_version = $4, next_run_at = $5 where id = $1",
    [f.id, def.name, def.trigger.type, version, nextFlowRun(def.trigger, deps.ctx.timezone, deps.ctx.now)],
  );
  return { version };
}

export async function setFlowEnabled(deps: ServiceDeps, id: string, enabled: boolean): Promise<void> {
  const f = await ownFlow(deps, id);
  const def = await flowDefinition(deps.q, f.id, f.current_version);
  await deps.q.query("update automation_flows set enabled = $2, next_run_at = $3 where id = $1", [
    f.id, enabled, enabled ? nextFlowRun(def.trigger, deps.ctx.timezone, deps.ctx.now) : null,
  ]);
}

export async function deleteFlow(deps: ServiceDeps, id: string): Promise<void> {
  const f = await ownFlow(deps, id);
  await deps.q.query("delete from automation_flows where id = $1", [f.id]);
}

export async function flowDefinition(q: Queryable, flowId: string, version: number): Promise<RuleDefinition> {
  const [row] = await q.query<{ definition: unknown }>("select definition from automation_flow_versions where flow_id = $1 and version = $2", [flowId, version]);
  if (!row) throw new DomainError("not_found", "Versão da regra não encontrada.");
  return parseDefinition(row.definition);
}

export async function listFlows({ q, ctx }: ServiceDeps): Promise<(FlowRow & { definition: RuleDefinition })[]> {
  const rows = await q.query<FlowRow & { definition: unknown }>(
    `select f.id, f.workspace_id, f.owner_id, f.name, f.enabled, f.current_version, f.trigger_type, f.next_run_at, f.last_run_at, f.created_at, v.definition
     from automation_flows f join automation_flow_versions v on v.flow_id = f.id and v.version = f.current_version
     where f.workspace_id = $1 and f.owner_id = $2 order by f.created_at`,
    [ctx.workspaceId, ctx.userId],
  );
  return rows.map((r) => ({ ...r, definition: parseDefinition(r.definition) }));
}

export async function listFlowVersions(deps: ServiceDeps, id: string) {
  const f = await ownFlow(deps, id);
  return deps.q.query<{ version: number; definition: RuleDefinition; created_at: Date }>(
    "select version, definition, created_at from automation_flow_versions where flow_id = $1 order by version desc limit 50",
    [f.id],
  );
}

export async function listFlowRuns({ q, ctx }: ServiceDeps, flowId?: string, limit = 30) {
  return q.query<{ id: string; flow_id: string; name: string; version: number; event_key: string; status: string; depth: number; output: unknown; error: string | null; ran_at: Date }>(
    `select r.id, r.flow_id, f.name, r.version, r.event_key, r.status, r.depth, r.output, r.error, r.ran_at
     from automation_flow_runs r join automation_flows f on f.id = r.flow_id
     where r.workspace_id = $1 and r.owner_id = $2 and ($3::uuid is null or r.flow_id = $3)
     order by r.ran_at desc, r.created_at desc limit $4`,
    [ctx.workspaceId, ctx.userId, flowId ?? null, Math.min(limit, 200)],
  );
}

// ---------------------------------------------------------------- Planejamento (compartilhado: simulação e execução)

export type PlanStatus = "would_run" | "condition_false" | "already_ran" | "self_loop" | "max_depth" | "rate_limited";

export interface PlannedAction {
  type: Action["type"];
  label: string;
  title: string;
  body?: string;
  channels?: string[];
  priority?: string;
  dueAt?: Date | null;
  remindAt?: Date;
}

export interface PlanItem {
  eventKey: string;
  fields: TriggerEvent["fields"];
  status: PlanStatus;
  depth: number;
  reason: string;
  actions: PlannedAction[];
  calculation?: TriggerEvent["calculation"];
}

const REASONS: Record<PlanStatus, string> = {
  would_run: "Condições atendidas.",
  condition_false: "Condições não atendidas.",
  already_ran: "Este evento já foi processado por esta regra.",
  self_loop: "O evento veio de algo criado por esta mesma regra (anti-loop).",
  max_depth: `Cadeia de automações passou da profundidade máxima (${MAX_DEPTH}).`,
  rate_limited: "Limite de execuções da regra atingido.",
};

interface PlanTarget {
  flowId: string | null;
  workspaceId: string;
  ownerId: string;
  timezone: string;
  createdAt: Date;
  definition: RuleDefinition;
}

function planActions(def: RuleDefinition, fields: TriggerEvent["fields"], now: Date): PlannedAction[] {
  return def.actions.map((a) => {
    const title = renderTemplate(a.title, def.trigger.type, fields).slice(0, 200) || ACTION_LABELS[a.type];
    switch (a.type) {
      case "notify":
        return { type: a.type, label: ACTION_LABELS[a.type], title: title.slice(0, 120), body: renderTemplate(a.body, def.trigger.type, fields) || title, channels: a.channels };
      case "create_task":
        return { type: a.type, label: ACTION_LABELS[a.type], title, priority: a.priority, dueAt: a.dueInDays === undefined ? null : new Date(now.getTime() + a.dueInDays * 86_400_000) };
      case "create_reminder":
        return { type: a.type, label: ACTION_LABELS[a.type], title, remindAt: new Date(now.getTime() + a.inMinutes * 60_000) };
    }
  });
}

export async function planFlow(q: Queryable, t: PlanTarget, now: Date): Promise<PlanItem[]> {
  const def = t.definition;
  const since = new Date(Math.max(t.createdAt.getTime(), now.getTime() - EVENT_WINDOW_MS));
  const events = await collectEvents(q, def.trigger, { scope: { workspaceId: t.workspaceId, ownerId: t.ownerId }, timezone: t.timezone, now, since });
  if (!events.length) return [];

  let done = new Set<string>();
  let usedHour = 0;
  let usedDay = 0;
  if (t.flowId) {
    const prior = await q.query<{ event_key: string }>("select event_key from automation_flow_runs where flow_id = $1 and event_key = any($2::text[])", [t.flowId, events.map((e) => e.key)]);
    done = new Set(prior.map((p) => p.event_key));
    const [c] = await q.query<{ hour: number; day: number }>(
      `select count(*) filter (where ran_at > $2::timestamptz - interval '1 hour')::int as hour,
              count(*) filter (where ran_at > $2::timestamptz - interval '1 day')::int as day
       from automation_flow_runs where flow_id = $1 and status = 'succeeded' and ran_at <= $2`,
      [t.flowId, now],
    );
    usedHour = c.hour;
    usedDay = c.day;
  }

  const resourceIds = events.filter((e) => e.resource).map((e) => e.resource!.id);
  const artifacts = resourceIds.length
    ? await q.query<{ resource_id: string; flow_id: string; depth: number }>(
        "select resource_id, flow_id, depth from automation_artifacts where workspace_id = $1 and resource_type = 'task' and resource_id = any($2::uuid[])",
        [t.workspaceId, resourceIds],
      )
    : [];
  const byResource = new Map(artifacts.map((a) => [a.resource_id, a]));

  const items: PlanItem[] = [];
  for (const e of events) {
    const origin = e.resource ? byResource.get(e.resource.id) : undefined;
    const depth = origin?.depth ?? 0;
    let status: PlanStatus;
    if (done.has(e.key)) status = "already_ran";
    else if (origin && t.flowId && origin.flow_id === t.flowId) status = "self_loop";
    else if (depth >= MAX_DEPTH) status = "max_depth";
    else if (!evaluateConditions(def.conditions, e.fields)) status = "condition_false";
    else if (usedHour >= def.limits.maxPerHour || usedDay >= def.limits.maxPerDay) status = "rate_limited";
    else {
      status = "would_run";
      usedHour++;
      usedDay++;
    }
    items.push({
      eventKey: e.key, fields: e.fields, status, depth, reason: REASONS[status], calculation: e.calculation,
      actions: status === "would_run" ? planActions(def, e.fields, now) : [],
    });
  }
  return items;
}

/**
 * Simulação (dry-run): mesma avaliação da execução real, SEM gravar nada (só SELECTs).
 * Aceita uma regra salva (flowId) ou uma definição ainda não salva (formulário).
 */
export async function simulateFlow(deps: ServiceDeps, input: { flowId?: string; definition?: unknown }): Promise<{ definition: RuleDefinition; items: PlanItem[] }> {
  let target: PlanTarget;
  if (input.flowId) {
    const f = await ownFlow(deps, input.flowId);
    const definition = input.definition === undefined ? await flowDefinition(deps.q, f.id, f.current_version) : validate(input.definition);
    target = { flowId: f.id, workspaceId: f.workspace_id, ownerId: f.owner_id, timezone: deps.ctx.timezone, createdAt: f.created_at, definition };
  } else {
    // Regra nova: considera os eventos da última janela (como se tivesse sido criada há 24 h).
    target = {
      flowId: null, workspaceId: deps.ctx.workspaceId, ownerId: deps.ctx.userId, timezone: deps.ctx.timezone,
      createdAt: new Date(deps.ctx.now.getTime() - EVENT_WINDOW_MS), definition: validate(input.definition),
    };
  }
  return { definition: target.definition, items: await planFlow(deps.q, target, deps.ctx.now) };
}

// ---------------------------------------------------------------- Execução (job de sistema, service role)

interface DueFlow extends FlowRow {
  timezone: string;
  definition: unknown;
}

async function applyItem(q: Queryable, flow: DueFlow, def: RuleDefinition, item: PlanItem, now: Date): Promise<"ran" | "duplicate"> {
  const run = await q.query<{ id: string }>(
    `insert into automation_flow_runs (flow_id, workspace_id, owner_id, version, event_key, depth, status, ran_at)
     values ($1, $2, $3, $4, $5, $6, 'running', $7) on conflict (flow_id, event_key) do nothing returning id`,
    [flow.id, flow.workspace_id, flow.owner_id, flow.current_version, item.eventKey, item.depth, now],
  );
  if (!run.length) return "duplicate";
  const runId = run[0].id;
  const created: { type: string; id: string }[] = [];
  for (const [i, a] of item.actions.entries()) {
    const key = `flow:${flow.id}:${item.eventKey}:${i}`.slice(0, 250);
    if (a.type === "notify") {
      const rows = await q.query<{ id: string }>(
        `insert into notification_outbox (workspace_id, user_id, kind, title, body, channels, dedupe_key, data)
         values ($1, $2, 'automation', $3, $4, $5, $6, $7) on conflict (user_id, dedupe_key) do nothing returning id`,
        [flow.workspace_id, flow.owner_id, a.title, a.body ?? a.title, a.channels ?? ["dashboard"], key,
          JSON.stringify({ flowId: flow.id, version: flow.current_version, eventKey: item.eventKey, calculation: item.calculation ?? null })],
      );
      if (rows[0]) created.push({ type: "notification", id: rows[0].id });
    } else if (a.type === "create_task") {
      const rows = await q.query<{ id: string }>(
        `insert into tasks (workspace_id, owner_id, title, priority, due_at, source, idempotency_key, notes)
         values ($1, $2, $3, $4, $5, 'automation', $6, $7) on conflict (workspace_id, idempotency_key) do nothing returning id`,
        [flow.workspace_id, flow.owner_id, a.title, a.priority ?? "medium", a.dueAt ?? null, key, `Criada pela automação “${def.name}” (v${flow.current_version}).`],
      );
      if (rows[0]) created.push({ type: "task", id: rows[0].id });
    } else {
      const rows = await q.query<{ id: string }>(
        `insert into reminders (workspace_id, owner_id, title, remind_at, timezone, idempotency_key)
         values ($1, $2, $3, $4, $5, $6) on conflict (workspace_id, idempotency_key) do nothing returning id`,
        [flow.workspace_id, flow.owner_id, a.title, a.remindAt, flow.timezone, key],
      );
      if (rows[0]) created.push({ type: "reminder", id: rows[0].id });
    }
  }
  for (const c of created) {
    await q.query(
      `insert into automation_artifacts (flow_id, run_id, workspace_id, resource_type, resource_id, depth)
       values ($1, $2, $3, $4, $5, $6) on conflict (resource_type, resource_id) do nothing`,
      [flow.id, runId, flow.workspace_id, c.type, c.id, item.depth + 1],
    );
  }
  await q.query("update automation_flow_runs set status = 'succeeded', output = $2 where id = $1", [
    runId, JSON.stringify({ actions: item.actions.map((a) => a.type), created, fields: item.fields, calculation: item.calculation ?? null }),
  ]);
  return "ran";
}

export interface FlowRunSummary {
  ran: number;
  skipped: number;
  rateLimited: number;
  failed: number;
}

/** Executa uma regra já carregada (dentro de uma transação de service role, filtrada pelo workspace da regra). */
export async function executeFlow(q: Queryable, flow: DueFlow, now: Date): Promise<FlowRunSummary> {
  const def = parseDefinition(flow.definition);
  const items = await planFlow(q, { flowId: flow.id, workspaceId: flow.workspace_id, ownerId: flow.owner_id, timezone: flow.timezone, createdAt: flow.created_at, definition: def }, now);
  const s: FlowRunSummary = { ran: 0, skipped: 0, rateLimited: 0, failed: 0 };
  for (const item of items) {
    if (item.status === "would_run") {
      if ((await applyItem(q, flow, def, item, now)) === "ran") s.ran++;
      else s.skipped++;
    } else if (item.status === "rate_limited") s.rateLimited++;
    else s.skipped++;
  }
  await q.query("update automation_flows set last_run_at = $2, next_run_at = $3 where id = $1", [flow.id, now, nextFlowRun(def.trigger, flow.timezone, now)]);
  return s;
}

const DUE_SELECT = `select f.id, f.workspace_id, f.owner_id, f.name, f.enabled, f.current_version, f.trigger_type, f.next_run_at, f.last_run_at, f.created_at,
    coalesce(p.timezone, 'America/Sao_Paulo') as timezone, v.definition
  from automation_flows f
  join automation_flow_versions v on v.flow_id = f.id and v.version = f.current_version
  join workspace_members m on m.workspace_id = f.workspace_id and m.user_id = f.owner_id
  join workspaces w on w.id = f.workspace_id and w.deleted_at is null
  left join profiles p on p.id = f.owner_id`;

/** Varredura agendada (cron/fila): regras ativas vencidas. Cada regra em sua própria transação. */
export async function runDueFlows(db: Database, now: Date, limit = 50): Promise<FlowRunSummary & { flows: number }> {
  const flows = await db.asService((q) =>
    q.query<DueFlow>(`${DUE_SELECT} where f.enabled and f.next_run_at is not null and f.next_run_at <= $1 order by f.next_run_at limit $2`, [now, limit]),
  );
  const total = { flows: flows.length, ran: 0, skipped: 0, rateLimited: 0, failed: 0 };
  for (const flow of flows) {
    try {
      const r = await db.asService((q) => executeFlow(q, flow, now));
      total.ran += r.ran;
      total.skipped += r.skipped;
      total.rateLimited += r.rateLimited;
    } catch (e) {
      total.failed++;
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      await db.asService(async (q) => {
        await q.query(
          `insert into automation_flow_runs (flow_id, workspace_id, owner_id, version, event_key, status, error, ran_at)
           values ($1, $2, $3, $4, $5, 'failed', $6, $7) on conflict (flow_id, event_key) do update set error = excluded.error`,
          [flow.id, flow.workspace_id, flow.owner_id, flow.current_version, `error:${localDateString(now, flow.timezone)}`, message, now],
        );
        await q.query("update automation_flows set next_run_at = $2 where id = $1", [flow.id, new Date(now.getTime() + 30 * 60_000)]);
      });
    }
  }
  return total;
}

/** Executa agora uma regra do próprio usuário (botão "Executar agora"); mesmas garantias da varredura. */
export async function runFlowNow(db: Database, userId: string, workspaceId: string, flowId: string, now: Date): Promise<FlowRunSummary> {
  // Posse verificada sob RLS antes de usar service role.
  const own = await db.asUser(userId, (q) => q.query<{ id: string }>("select id from automation_flows where id = $1 and workspace_id = $2 and owner_id = $3", [flowId, workspaceId, userId]));
  if (!own.length) throw new DomainError("not_found", "Regra não encontrada.");
  return db.asService(async (q) => {
    const [flow] = await q.query<DueFlow>(`${DUE_SELECT} where f.id = $1 and f.workspace_id = $2 and f.owner_id = $3`, [flowId, workspaceId, userId]);
    if (!flow) throw new DomainError("not_found", "Regra não encontrada.");
    if (!flow.enabled) throw new DomainError("invalid", "Ative a regra antes de executá-la.");
    return executeFlow(q, flow, now);
  });
}
