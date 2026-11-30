"use client";

import { useActionState, useState } from "react";
import { saveRuleAction, simulateRuleAction } from "@/app/app/automacoes/regras/actions";
import { RuleSimulationResult } from "@/components/app/rule-simulation";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { FORM_ROWS, TRIGGER_FIELDS, TRIGGER_LABELS, TRIGGER_TYPES, type RuleDefinition, type TriggerType } from "@/server/automations/dsl";

const CMP_LABELS = { eq: "igual a", neq: "diferente de", gt: "maior que", gte: "maior ou igual a", lt: "menor que", lte: "menor ou igual a", contains: "contém" } as const;
const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function centsToReais(c: unknown): string {
  return typeof c === "number" ? (c / 100).toFixed(2).replace(".", ",") : "";
}

/**
 * Editor de regra: o formulário monta o JSON da DSL no servidor (definitionFromForm) e a validação
 * é sempre a do servidor (Zod). "Simular" avalia sem gravar; "Salvar" cria a versão 1 ou uma nova versão.
 */
export function RuleEditor({ id, initial }: { id?: string; initial?: RuleDefinition }) {
  const [save, saveAction, saving] = useActionState(saveRuleAction, {});
  const [sim, simAction, simulating] = useActionState(simulateRuleAction, {});
  const [trigger, setTrigger] = useState<TriggerType>(initial?.trigger.type ?? "transaction.created");
  const [advanced, setAdvanced] = useState(false);
  const fields = TRIGGER_FIELDS[trigger];
  const t = (initial?.trigger ?? {}) as Record<string, unknown>;
  const conds = initial?.conditions?.items.filter((i) => !("op" in i)) ?? [];
  const nested = initial?.conditions?.items.some((i) => "op" in i) ?? false;
  const prefix = id ? `rule-${id.slice(0, 8)}` : "rule-new";

  return (
    <form action={saveAction} className="space-y-4" aria-label={id ? "Editar regra" : "Nova regra"}>
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <input type="hidden" name="from_form" value="1" />
      <Field label="Nome" htmlFor={`${prefix}-name`}><Input id={`${prefix}-name`} name="name" required maxLength={80} defaultValue={initial?.name} /></Field>

      {advanced || nested ? (
        <Field label="Definição JSON (modo avançado)" htmlFor={`${prefix}-json`} hint="Validada no servidor: gatilhos, campos e ações fora da lista permitida são recusados.">
          <Textarea id={`${prefix}-json`} name="definition_json" rows={14} className="font-mono text-xs" defaultValue={JSON.stringify(initial ?? {
            name: "Minha regra", trigger: { type: "transaction.created" },
            conditions: { op: "and", items: [{ field: "amountCents", cmp: "gte", value: 50000 }] },
            actions: [{ type: "notify", channels: ["dashboard"], title: "Gasto de {{amountCents}}", body: "{{description}}" }],
            limits: { maxPerHour: 5, maxPerDay: 20 },
          }, null, 2)} />
        </Field>
      ) : (
        <>
          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted">Quando (gatilho)</legend>
            <Select aria-label="Gatilho" name="trigger" value={trigger} onChange={(e) => setTrigger(e.target.value as TriggerType)}>
              {TRIGGER_TYPES.map((k) => <option key={k} value={k}>{TRIGGER_LABELS[k]}</option>)}
            </Select>
            {trigger === "schedule.daily" || trigger === "schedule.weekly" ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Horário local" htmlFor={`${prefix}-time`}><Input id={`${prefix}-time`} name="time" type="time" required defaultValue={(t.time as string) ?? "08:00"} /></Field>
                {trigger === "schedule.weekly" ? (
                  <Field label="Dia da semana" htmlFor={`${prefix}-wd`}>
                    <Select id={`${prefix}-wd`} name="weekday" defaultValue={String(t.weekday ?? 1)}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select>
                  </Field>
                ) : null}
              </div>
            ) : null}
            {trigger === "document.expiring" ? <Field label="Avisar quantos dias antes" htmlFor={`${prefix}-db`}><Input id={`${prefix}-db`} name="daysBefore" type="number" min={0} max={120} defaultValue={String(t.daysBefore ?? 15)} /></Field> : null}
            {trigger === "balance.below" ? <Field label="Saldo mínimo (R$)" htmlFor={`${prefix}-th`}><Input id={`${prefix}-th`} name="threshold" inputMode="decimal" required defaultValue={centsToReais(t.thresholdCents) || "500,00"} /></Field> : null}
            {trigger === "spending.above_average" ? <Field label="Acima da média em (%)" htmlFor={`${prefix}-pct`} hint="Compara o mês até hoje com a média mensal dos 3 meses anteriores, por categoria."><Input id={`${prefix}-pct`} name="thresholdPct" type="number" min={1} max={500} defaultValue={String(t.thresholdPct ?? 30)} /></Field> : null}
            {trigger === "card.limit_usage" ? <Field label="Uso do limite a partir de (%)" htmlFor={`${prefix}-pct`}><Input id={`${prefix}-pct`} name="thresholdPct" type="number" min={1} max={100} defaultValue={String(t.thresholdPct ?? 80)} /></Field> : null}
          </fieldset>

          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted">Se (condições, opcional)</legend>
            <Select aria-label="Combinar condições" name="cond_op" defaultValue={initial?.conditions?.op ?? "and"} className="w-auto">
              <option value="and">Todas (E)</option><option value="or">Qualquer uma (OU)</option>
            </Select>
            {Array.from({ length: FORM_ROWS }, (_, i) => {
              const c = conds[i] as { field: string; cmp: string; value: string | number } | undefined;
              const money = c && fields[c.field]?.type === "money";
              return (
                <div key={`${trigger}-${i}`} className="grid gap-2 sm:grid-cols-3">
                  <Select aria-label={`Campo da condição ${i + 1}`} name={`cond_field_${i}`} defaultValue={c?.field ?? ""}>
                    <option value="">—</option>
                    {Object.entries(fields).map(([k, f]) => <option key={k} value={k}>{f.label}{f.type === "money" ? " (R$)" : ""}</option>)}
                  </Select>
                  <Select aria-label={`Comparação ${i + 1}`} name={`cond_cmp_${i}`} defaultValue={c?.cmp ?? "gte"}>
                    {Object.entries(CMP_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </Select>
                  <Input aria-label={`Valor ${i + 1}`} name={`cond_value_${i}`} defaultValue={c ? (money ? centsToReais(c.value) : String(c.value)) : ""} />
                </div>
              );
            })}
          </fieldset>

          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted">Então (ações permitidas)</legend>
            <p className="text-[11px] text-subtle">Use variáveis do gatilho no texto: {Object.keys(fields).map((k) => `{{${k}}}`).join(" ")}. Automações nunca movimentam dinheiro.</p>
            {Array.from({ length: FORM_ROWS }, (_, i) => <ActionRow key={i} i={i} prefix={prefix} initial={initial?.actions[i]} />)}
          </fieldset>
        </>
      )}

      <fieldset className="grid grid-cols-2 gap-3">
        <legend className="mb-1 text-xs font-medium text-muted">Limites anti-loop</legend>
        <Field label="Máx. por hora" htmlFor={`${prefix}-mh`}><Input id={`${prefix}-mh`} name="maxPerHour" type="number" min={1} max={60} defaultValue={String(initial?.limits.maxPerHour ?? 5)} /></Field>
        <Field label="Máx. por dia" htmlFor={`${prefix}-md`}><Input id={`${prefix}-md`} name="maxPerDay" type="number" min={1} max={500} defaultValue={String(initial?.limits.maxPerDay ?? 20)} /></Field>
      </fieldset>

      {!nested ? (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} className="accent-[var(--gold)]" />Editar como JSON (avançado)
        </label>
      ) : null}

      <div aria-live="polite" className="space-y-2">
        {save.error ? <Alert tone="danger">{save.error}</Alert> : null}
        {save.ok && save.message ? <Alert tone="success">{save.message}</Alert> : null}
        {sim.error ? <Alert tone="danger">{sim.error}</Alert> : null}
        {sim.ok ? <RuleSimulationResult message={sim.message} items={sim.items ?? []} /> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>{saving ? "Salvando…" : id ? "Salvar nova versão" : "Criar regra"}</Button>
        <Button type="submit" variant="secondary" formAction={simAction} disabled={simulating}>{simulating ? "Simulando…" : "Simular"}</Button>
      </div>
    </form>
  );
}

function ActionRow({ i, prefix, initial }: { i: number; prefix: string; initial?: RuleDefinition["actions"][number] }) {
  const [type, setType] = useState<string>(initial?.type ?? (i === 0 ? "notify" : ""));
  const a = (initial ?? {}) as Record<string, unknown>;
  const id = `${prefix}-a${i}`;
  return (
    <div className="space-y-2 border-t border-border pt-2 first:border-0 first:pt-0">
      <Select aria-label={`Ação ${i + 1}`} name={`action_type_${i}`} value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">{i === 0 ? "Escolha uma ação" : "— sem ação —"}</option>
        <option value="notify">Notificar (painel/e-mail)</option>
        <option value="create_task">Criar tarefa</option>
        <option value="create_reminder">Criar lembrete</option>
      </Select>
      {type ? <Input aria-label={`Título da ação ${i + 1}`} name={`action_title_${i}`} required maxLength={200} defaultValue={(a.title as string) ?? ""} placeholder="Título" /> : null}
      {type === "notify" ? (
        <>
          <Textarea aria-label={`Mensagem da ação ${i + 1}`} name={`action_body_${i}`} rows={2} maxLength={300} defaultValue={(a.body as string) ?? ""} placeholder="Mensagem" />
          <label className="flex items-center gap-2 text-xs text-muted" htmlFor={`${id}-email`}>
            <input id={`${id}-email`} type="checkbox" name={`action_email_${i}`} defaultChecked={Array.isArray(a.channels) && a.channels.includes("email")} className="accent-[var(--gold)]" />Também por e-mail
          </label>
        </>
      ) : null}
      {type === "create_task" ? (
        <div className="grid grid-cols-2 gap-2">
          <Select aria-label={`Prioridade da ação ${i + 1}`} name={`action_priority_${i}`} defaultValue={(a.priority as string) ?? "medium"}>
            <option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option>
          </Select>
          <Input aria-label={`Prazo em dias da ação ${i + 1}`} name={`action_due_${i}`} type="number" min={0} max={365} placeholder="Prazo (dias)" defaultValue={a.dueInDays === undefined ? "" : String(a.dueInDays)} />
        </div>
      ) : null}
      {type === "create_reminder" ? <Input aria-label={`Minutos até o lembrete da ação ${i + 1}`} name={`action_minutes_${i}`} type="number" min={5} max={86400} defaultValue={String(a.inMinutes ?? 60)} /> : null}
    </div>
  );
}
