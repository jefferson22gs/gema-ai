import { z } from "zod";
import { formatCents } from "@/lib/money";

/**
 * DSL JSON das automações genéricas (AUT-02): gatilho → condições (AND/OR) → ações.
 * Tudo validado por Zod em objetos estritos: tipo de gatilho/ação desconhecido, campo fora da lista
 * permitida do gatilho ou valor do tipo errado são rejeitados. Ações são só de aviso/organização
 * (notificar, criar tarefa, criar lembrete) — NUNCA movimentação financeira.
 */

export const TRIGGER_TYPES = [
  "schedule.daily", "schedule.weekly", "transaction.created", "task.overdue", "document.expiring",
  "balance.below", "spending.above_average", "card.limit_usage", "goal.reached",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export type FieldType = "string" | "number" | "money";

/** Campos que cada gatilho expõe para condições e modelos de texto. */
export const TRIGGER_FIELDS: Record<TriggerType, Record<string, { label: string; type: FieldType }>> = {
  "schedule.daily": {
    date: { label: "Data", type: "string" }, weekday: { label: "Dia da semana (0=domingo)", type: "number" },
    openTasks: { label: "Tarefas abertas", type: "number" }, overdueTasks: { label: "Tarefas atrasadas", type: "number" },
    balanceCents: { label: "Saldo realizado", type: "money" },
  },
  "schedule.weekly": {
    date: { label: "Data", type: "string" }, weekday: { label: "Dia da semana (0=domingo)", type: "number" },
    openTasks: { label: "Tarefas abertas", type: "number" }, overdueTasks: { label: "Tarefas atrasadas", type: "number" },
    balanceCents: { label: "Saldo realizado", type: "money" },
  },
  "transaction.created": {
    kind: { label: "Tipo (expense/income)", type: "string" }, amountCents: { label: "Valor", type: "money" },
    description: { label: "Descrição", type: "string" }, category: { label: "Categoria", type: "string" },
    paymentMethod: { label: "Forma de pagamento", type: "string" },
  },
  "task.overdue": {
    title: { label: "Título", type: "string" }, priority: { label: "Prioridade", type: "string" },
    daysOverdue: { label: "Dias de atraso", type: "number" },
  },
  "document.expiring": {
    fileName: { label: "Arquivo", type: "string" }, docKind: { label: "Tipo de documento", type: "string" },
    daysLeft: { label: "Dias até vencer", type: "number" }, expiresOn: { label: "Vencimento", type: "string" },
  },
  "balance.below": {
    balanceCents: { label: "Saldo realizado", type: "money" }, thresholdCents: { label: "Limite", type: "money" },
    gapCents: { label: "Quanto falta para o limite", type: "money" },
  },
  "spending.above_average": {
    category: { label: "Categoria", type: "string" }, currentCents: { label: "Gasto no mês", type: "money" },
    averageCents: { label: "Média dos 3 meses anteriores", type: "money" }, increasePct: { label: "Aumento (%)", type: "number" },
    monthsWithData: { label: "Meses com dados", type: "number" },
  },
  "card.limit_usage": {
    card: { label: "Cartão", type: "string" }, limitCents: { label: "Limite", type: "money" },
    usedCents: { label: "Usado", type: "money" }, usagePct: { label: "Uso do limite (%)", type: "number" },
  },
  "goal.reached": {
    goal: { label: "Meta", type: "string" }, targetCents: { label: "Objetivo", type: "money" }, savedCents: { label: "Guardado", type: "money" },
  },
};

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  "schedule.daily": "Todo dia (horário local)",
  "schedule.weekly": "Toda semana (dia e horário local)",
  "transaction.created": "Transação criada",
  "task.overdue": "Tarefa vencida",
  "document.expiring": "Documento vencendo",
  "balance.below": "Saldo abaixo de um valor",
  "spending.above_average": "Gasto acima do padrão (média de 3 meses)",
  "card.limit_usage": "Fatura do cartão perto do limite",
  "goal.reached": "Meta atingida",
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário deve estar no formato HH:mm.");
const cents = z.number().int().min(0).max(100_000_000_00);

export const triggerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("schedule.daily"), time }),
  z.strictObject({ type: z.literal("schedule.weekly"), time, weekday: z.number().int().min(0).max(6) }),
  z.strictObject({ type: z.literal("transaction.created") }),
  z.strictObject({ type: z.literal("task.overdue") }),
  z.strictObject({ type: z.literal("document.expiring"), daysBefore: z.number().int().min(0).max(120) }),
  z.strictObject({ type: z.literal("balance.below"), thresholdCents: cents }),
  z.strictObject({ type: z.literal("spending.above_average"), thresholdPct: z.number().int().min(1).max(500) }),
  z.strictObject({ type: z.literal("card.limit_usage"), thresholdPct: z.number().int().min(1).max(100) }),
  z.strictObject({ type: z.literal("goal.reached") }),
]);
export type Trigger = z.infer<typeof triggerSchema>;

export const COMPARATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains"] as const;
export type Comparator = (typeof COMPARATORS)[number];

export interface Comparison {
  field: string;
  cmp: Comparator;
  value: string | number;
}
export interface ConditionGroup {
  op: "and" | "or";
  items: (Comparison | ConditionGroup)[];
}

const comparisonSchema = z.strictObject({
  field: z.string().min(1).max(40),
  cmp: z.enum(COMPARATORS),
  value: z.union([z.string().max(200), z.number().finite()]),
});

export const conditionGroupSchema: z.ZodType<ConditionGroup> = z.lazy(() =>
  z.strictObject({
    op: z.enum(["and", "or"]),
    items: z.array(z.union([comparisonSchema, conditionGroupSchema])).min(1).max(10),
  }),
);

const template = z.string().trim().min(1).max(300);

export const actionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("notify"),
    channels: z.array(z.enum(["dashboard", "email"])).min(1).max(2),
    title: template.max(120),
    body: template,
  }),
  z.strictObject({
    type: z.literal("create_task"),
    title: template.max(200),
    priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
    dueInDays: z.number().int().min(0).max(365).optional(),
  }),
  z.strictObject({
    type: z.literal("create_reminder"),
    title: template.max(200),
    inMinutes: z.number().int().min(5).max(60 * 24 * 60),
  }),
]);
export type Action = z.infer<typeof actionSchema>;

export const limitsSchema = z.strictObject({
  maxPerHour: z.number().int().min(1).max(60).default(5),
  maxPerDay: z.number().int().min(1).max(500).default(20),
});

export const definitionSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Dê um nome à regra.").max(80),
    trigger: triggerSchema,
    conditions: conditionGroupSchema.optional(),
    actions: z.array(actionSchema).min(1, "Inclua pelo menos uma ação.").max(5),
    limits: limitsSchema.default({ maxPerHour: 5, maxPerDay: 20 }),
  })
  .superRefine((d, ctx) => {
    const fields = TRIGGER_FIELDS[d.trigger.type];
    let count = 0;
    const walk = (g: ConditionGroup, depth: number, path: (string | number)[]) => {
      if (depth > 3) ctx.addIssue({ code: "custom", path, message: "Condições aninhadas demais (máximo 3 níveis)." });
      g.items.forEach((item, i) => {
        if ("op" in item) return walk(item, depth + 1, [...path, "items", i]);
        count++;
        const f = fields[item.field];
        const p = [...path, "items", i];
        if (!f) return ctx.addIssue({ code: "custom", path: [...p, "field"], message: `Campo "${item.field}" não é permitido para este gatilho.` });
        if (f.type === "string") {
          if (typeof item.value !== "string") ctx.addIssue({ code: "custom", path: [...p, "value"], message: `"${f.label}" compara com texto.` });
          if (!["eq", "neq", "contains"].includes(item.cmp)) ctx.addIssue({ code: "custom", path: [...p, "cmp"], message: `Comparação inválida para texto em "${f.label}".` });
        } else {
          if (typeof item.value !== "number") ctx.addIssue({ code: "custom", path: [...p, "value"], message: `"${f.label}" compara com número.` });
          if (item.cmp === "contains") ctx.addIssue({ code: "custom", path: [...p, "cmp"], message: `"contém" só vale para texto.` });
          if (f.type === "money" && typeof item.value === "number" && !Number.isInteger(item.value)) {
            ctx.addIssue({ code: "custom", path: [...p, "value"], message: "Valores monetários são em centavos inteiros." });
          }
        }
      });
    };
    if (d.conditions) walk(d.conditions, 1, ["conditions"]);
    if (count > 20) ctx.addIssue({ code: "custom", path: ["conditions"], message: "Máximo de 20 comparações." });
    d.actions.forEach((a, i) => {
      for (const key of ["title", "body"] as const) {
        const text = (a as Record<string, unknown>)[key];
        if (typeof text !== "string") continue;
        for (const m of text.matchAll(/\{\{\s*([a-zA-Z]+)\s*\}\}/g)) {
          if (!fields[m[1]]) ctx.addIssue({ code: "custom", path: ["actions", i, key], message: `Variável {{${m[1]}}} não existe para este gatilho.` });
        }
      }
    });
    if (d.limits.maxPerHour > d.limits.maxPerDay) ctx.addIssue({ code: "custom", path: ["limits"], message: "Limite por hora não pode passar o limite por dia." });
  });

export type RuleDefinition = z.infer<typeof definitionSchema>;

export class DefinitionError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join(" "));
    this.name = "DefinitionError";
  }
}

/** Valida JSON vindo do formulário/IA. Lança DefinitionError com mensagens em PT-BR. */
export function parseDefinition(input: unknown): RuleDefinition {
  const r = definitionSchema.safeParse(input);
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => {
    if (i.code === "invalid_union" || (i.code === "invalid_value" && i.path.includes("type"))) {
      return i.path[0] === "actions" ? "Ação não permitida." : i.path[0] === "trigger" ? "Gatilho não suportado." : "Estrutura inválida.";
    }
    if (i.code === "unrecognized_keys") return `Propriedade não permitida: ${i.keys.join(", ")}.`;
    return i.message;
  });
  throw new DefinitionError([...new Set(issues)]);
}

// ---------------------------------------------------------------- Avaliação (pura)

export type EventFields = Record<string, string | number>;

function compare(actual: string | number | undefined, cmp: Comparator, expected: string | number): boolean {
  if (actual === undefined) return false;
  if (typeof actual === "string" || typeof expected === "string") {
    const a = String(actual).toLocaleLowerCase("pt-BR");
    const e = String(expected).toLocaleLowerCase("pt-BR");
    if (cmp === "eq") return a === e;
    if (cmp === "neq") return a !== e;
    if (cmp === "contains") return a.includes(e);
    return false;
  }
  switch (cmp) {
    case "eq": return actual === expected;
    case "neq": return actual !== expected;
    case "gt": return actual > expected;
    case "gte": return actual >= expected;
    case "lt": return actual < expected;
    case "lte": return actual <= expected;
    default: return false;
  }
}

export function evaluateConditions(group: ConditionGroup | undefined, fields: EventFields): boolean {
  if (!group) return true;
  const results = group.items.map((item) => ("op" in item ? evaluateConditions(item, fields) : compare(fields[item.field], item.cmp, item.value)));
  return group.op === "and" ? results.every(Boolean) : results.some(Boolean);
}

/** Substitui {{campo}} pelos valores do evento (dinheiro formatado em R$). */
export function renderTemplate(text: string, trigger: TriggerType, fields: EventFields): string {
  const meta = TRIGGER_FIELDS[trigger];
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, k: string) => {
    const v = fields[k];
    if (v === undefined || !meta[k]) return "";
    return meta[k].type === "money" && typeof v === "number" ? formatCents(v) : String(v);
  });
}

// ---------------------------------------------------------------- Formulário ⇒ JSON

/** Máximo de linhas de condição/ação no formulário simples (o JSON avançado aceita mais). */
export const FORM_ROWS = 3;

type FormGet = (key: string) => string | undefined;

function reaisToCents(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const cleaned = v.replace(/R\$\s?/i, "").replace(/\s/g, "");
  const normalized = cleaned.includes(",") ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

const int = (v: string | undefined) => (v === undefined || v === "" ? undefined : Number(v));

/**
 * Monta o JSON da regra a partir dos campos do formulário (sem validar; a validação é parseDefinition).
 * Se `definition_json` vier preenchido (modo avançado), ele prevalece. Valores monetários do formulário
 * são em reais e viram centavos aqui.
 */
export function definitionFromForm(get: FormGet): unknown {
  const raw = get("definition_json");
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      throw new DefinitionError(["JSON da regra inválido."]);
    }
  }
  const type = get("trigger") as TriggerType | undefined;
  const trigger: Record<string, unknown> = { type };
  if (type === "schedule.daily" || type === "schedule.weekly") trigger.time = get("time") ?? "08:00";
  if (type === "schedule.weekly") trigger.weekday = int(get("weekday")) ?? 1;
  if (type === "document.expiring") trigger.daysBefore = int(get("daysBefore")) ?? 15;
  if (type === "balance.below") trigger.thresholdCents = reaisToCents(get("threshold")) ?? 0;
  if (type === "spending.above_average") trigger.thresholdPct = int(get("thresholdPct")) ?? 30;
  if (type === "card.limit_usage") trigger.thresholdPct = int(get("thresholdPct")) ?? 80;

  const fields = type && TRIGGER_FIELDS[type] ? TRIGGER_FIELDS[type] : {};
  const items: Comparison[] = [];
  for (let i = 0; i < FORM_ROWS; i++) {
    const field = get(`cond_field_${i}`);
    const cmp = get(`cond_cmp_${i}`) as Comparator | undefined;
    const value = get(`cond_value_${i}`);
    if (!field || !cmp || value === undefined) continue;
    const meta = fields[field];
    const parsed = !meta || meta.type === "string" ? value : meta.type === "money" ? (reaisToCents(value) ?? value) : Number.isFinite(Number(value.replace(",", "."))) ? Number(value.replace(",", ".")) : value;
    items.push({ field, cmp, value: parsed });
  }

  const actions: Record<string, unknown>[] = [];
  for (let i = 0; i < FORM_ROWS; i++) {
    const at = get(`action_type_${i}`);
    if (!at) continue;
    const title = get(`action_title_${i}`) ?? "";
    if (at === "notify") actions.push({ type: at, channels: get(`action_email_${i}`) ? ["dashboard", "email"] : ["dashboard"], title, body: get(`action_body_${i}`) ?? title });
    else if (at === "create_task") {
      const due = int(get(`action_due_${i}`));
      actions.push({ type: at, title, priority: get(`action_priority_${i}`) ?? "medium", ...(due === undefined ? {} : { dueInDays: due }) });
    } else if (at === "create_reminder") actions.push({ type: at, title, inMinutes: int(get(`action_minutes_${i}`)) ?? 60 });
    else actions.push({ type: at, title });
  }

  return {
    name: get("name") ?? "",
    trigger,
    ...(items.length ? { conditions: { op: get("cond_op") === "or" ? "or" : "and", items } } : {}),
    actions,
    limits: { maxPerHour: int(get("maxPerHour")) ?? 5, maxPerDay: int(get("maxPerDay")) ?? 20 },
  };
}

export const ACTION_LABELS: Record<Action["type"], string> = {
  notify: "Notificar",
  create_task: "Criar tarefa",
  create_reminder: "Criar lembrete",
};
