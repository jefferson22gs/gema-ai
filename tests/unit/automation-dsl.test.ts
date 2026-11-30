import { describe, expect, it } from "vitest";
import { DefinitionError, definitionFromForm, evaluateConditions, parseDefinition, renderTemplate } from "@/server/automations/dsl";
import { nextFlowRun } from "@/server/automations/triggers";

const base = {
  name: "Gasto alto",
  trigger: { type: "transaction.created" },
  conditions: { op: "and", items: [{ field: "amountCents", cmp: "gte", value: 50000 }] },
  actions: [{ type: "notify", channels: ["dashboard"], title: "Gasto de {{amountCents}}", body: "{{description}}" }],
};

describe("DSL de automações (AUT-02)", () => {
  it("aceita definição válida e aplica limites padrão", () => {
    const d = parseDefinition(base);
    expect(d.limits).toEqual({ maxPerHour: 5, maxPerDay: 20 });
    expect(d.actions[0].type).toBe("notify");
  });

  it("rejeita ação proibida (movimentação financeira)", () => {
    expect(() => parseDefinition({ ...base, actions: [{ type: "transfer_money", amountCents: 1000, to: "x" }] })).toThrow(DefinitionError);
    expect(() => parseDefinition({ ...base, actions: [{ type: "create_transaction", amountCents: 1000 }] })).toThrow(/Ação não permitida/);
    expect(() => parseDefinition({ ...base, actions: [{ type: "pay_bill" }] })).toThrow(/Ação não permitida/);
  });

  it("rejeita campo não permitido para o gatilho", () => {
    expect(() => parseDefinition({ ...base, conditions: { op: "and", items: [{ field: "owner_id", cmp: "eq", value: "x" }] } })).toThrow(/não é permitido/);
    // usagePct existe só em card.limit_usage
    expect(() => parseDefinition({ ...base, conditions: { op: "or", items: [{ field: "usagePct", cmp: "gt", value: 1 }] } })).toThrow(/não é permitido/);
  });

  it("rejeita propriedades extras, tipos errados, variáveis inexistentes e gatilho desconhecido", () => {
    expect(() => parseDefinition({ ...base, sql: "drop table x" })).toThrow(/não permitida: sql/);
    expect(() => parseDefinition({ ...base, conditions: { op: "and", items: [{ field: "amountCents", cmp: "gt", value: "muito" }] } })).toThrow(/número/);
    expect(() => parseDefinition({ ...base, conditions: { op: "and", items: [{ field: "description", cmp: "gt", value: "a" }] } })).toThrow(/texto/);
    expect(() => parseDefinition({ ...base, conditions: { op: "and", items: [{ field: "amountCents", cmp: "gt", value: 10.5 }] } })).toThrow(/centavos/);
    expect(() => parseDefinition({ ...base, actions: [{ type: "notify", channels: ["dashboard"], title: "{{senha}}", body: "x" }] })).toThrow(/\{\{senha\}\}/);
    expect(() => parseDefinition({ ...base, trigger: { type: "webhook.any" } })).toThrow(/Gatilho não suportado/);
    expect(() => parseDefinition({ ...base, actions: [{ type: "notify", channels: ["whatsapp"], title: "a", body: "b" }] })).toThrow(DefinitionError);
    expect(() => parseDefinition({ ...base, limits: { maxPerHour: 30, maxPerDay: 10 } })).toThrow(/por hora/);
    expect(() => parseDefinition({ ...base, actions: [] })).toThrow(/pelo menos uma ação/);
  });

  it("avalia AND/OR aninhados e texto sem diferenciar maiúsculas", () => {
    const g = { op: "or" as const, items: [
      { op: "and" as const, items: [{ field: "amountCents", cmp: "gte" as const, value: 1000 }, { field: "category", cmp: "eq" as const, value: "mercado" }] },
      { field: "description", cmp: "contains" as const, value: "uber" },
    ] };
    expect(evaluateConditions(g, { amountCents: 1500, category: "Mercado", description: "Compra" })).toBe(true);
    expect(evaluateConditions(g, { amountCents: 500, category: "Mercado", description: "UBER *TRIP" })).toBe(true);
    expect(evaluateConditions(g, { amountCents: 500, category: "Mercado", description: "Padaria" })).toBe(false);
    expect(evaluateConditions(undefined, {})).toBe(true);
    expect(evaluateConditions({ op: "and", items: [{ field: "ausente", cmp: "eq", value: 1 }] }, {})).toBe(false);
  });

  it("modelo de texto formata dinheiro e ignora variáveis desconhecidas", () => {
    const text = renderTemplate("Gasto de {{amountCents}} em {{category}}{{nada}}", "transaction.created", { amountCents: 123456, category: "Lazer" });
    expect(text.replace(/\s/g, " ")).toBe("Gasto de R$ 1.234,56 em Lazer");
  });

  it("formulário monta JSON válido (reais ⇒ centavos) e JSON avançado prevalece", () => {
    const form: Record<string, string> = {
      name: "Saldo baixo", trigger: "balance.below", threshold: "1.500,00",
      cond_field_0: "gapCents", cond_cmp_0: "gt", cond_value_0: "10,50",
      action_type_0: "notify", action_title_0: "Saldo em {{balanceCents}}", action_body_0: "Abaixo de {{thresholdCents}}", action_email_0: "on",
      action_type_1: "create_task", action_title_1: "Revisar gastos", action_priority_1: "high", action_due_1: "2",
      maxPerHour: "1", maxPerDay: "3",
    };
    const d = parseDefinition(definitionFromForm((k) => form[k]));
    expect(d.trigger).toEqual({ type: "balance.below", thresholdCents: 150000 });
    expect(d.conditions).toEqual({ op: "and", items: [{ field: "gapCents", cmp: "gt", value: 1050 }] });
    expect(d.actions).toEqual([
      { type: "notify", channels: ["dashboard", "email"], title: "Saldo em {{balanceCents}}", body: "Abaixo de {{thresholdCents}}" },
      { type: "create_task", title: "Revisar gastos", priority: "high", dueInDays: 2 },
    ]);
    expect(d.limits).toEqual({ maxPerHour: 1, maxPerDay: 3 });
    const json = JSON.stringify({ ...base, name: "Avançada" });
    expect(parseDefinition(definitionFromForm((k) => (k === "definition_json" ? json : form[k]))).name).toBe("Avançada");
    expect(() => definitionFromForm((k) => (k === "definition_json" ? "{oops" : undefined))).toThrow(/JSON da regra inválido/);
    expect(() => parseDefinition(definitionFromForm((k) => ({ ...form, action_type_0: "transfer" })[k]))).toThrow(/Ação não permitida/);
  });

  it("agenda diária/semanal no horário local e varredura de 15 min para eventos", () => {
    const after = new Date("2026-11-19T15:00:00Z"); // quinta 12:00 SP
    expect(nextFlowRun({ type: "schedule.daily", time: "18:00" }, "America/Sao_Paulo", after).toISOString()).toBe("2026-11-19T21:00:00.000Z");
    expect(nextFlowRun({ type: "schedule.weekly", time: "09:00", weekday: 1 }, "America/Sao_Paulo", after).toISOString()).toBe("2026-11-23T12:00:00.000Z");
    expect(nextFlowRun({ type: "goal.reached" }, "America/Sao_Paulo", after).toISOString()).toBe("2026-11-19T15:15:00.000Z");
  });
});
