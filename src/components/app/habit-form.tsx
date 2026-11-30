"use client";

import { useState } from "react";
import { createHabitAction } from "@/app/app/habitos/actions";
import { ActionForm } from "@/components/app/action-form";
import { Field, Input, Select } from "@/components/ui/primitives";

export function HabitForm({ shared }: { shared: boolean }) {
  const [frequency, setFrequency] = useState<"daily" | "weekly">("daily");
  return (
    <ActionForm action={createHabitAction} submitLabel="Criar hábito">
      <Field label="Hábito" htmlFor="hb-name"><Input id="hb-name" name="name" required maxLength={80} placeholder="Beber 2 L de água, ler 20 min…" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Frequência" htmlFor="hb-freq">
          <Select id="hb-freq" name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as "daily" | "weekly")}>
            <option value="daily">Todo dia</option>
            <option value="weekly">Por semana</option>
          </Select>
        </Field>
        {frequency === "weekly" ? (
          <Field label="Vezes por semana" htmlFor="hb-target">
            <Select id="hb-target" name="target" defaultValue="3">{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
          </Field>
        ) : null}
      </div>
      {shared ? <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="shared" className="accent-[var(--gold)]" />Visível para o workspace</label> : null}
    </ActionForm>
  );
}
