"use client";

import { useActionState, useState } from "react";
import { registerExpenseAction } from "@/app/app/familia/actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui/primitives";

/** Formulário de despesa compartilhada: valor exibido como prévia; a divisão oficial é calculada no servidor. */
export function SharedExpenseForm({ members, meId, today }: { members: { id: string; name: string }[]; meId: string; today: string }) {
  const [state, action, pending] = useActionState(registerExpenseAction, {});
  const [mode, setMode] = useState<"equal" | "exact" | "percent">("equal");
  const [selected, setSelected] = useState<string[]>(members.map((m) => m.id));
  // Chave por formulário: reenvio (duplo clique) não registra duas vezes; troca após sucesso.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [last, setLast] = useState(state);
  if (state !== last) {
    setLast(state);
    if (state.ok) setKey(crypto.randomUUID());
  }
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <form action={action} className="space-y-4" key={key}>
      <input type="hidden" name="idempotencyKey" value={key} />
      <Field label="Descrição" htmlFor="se-desc"><Input id="se-desc" name="description" required maxLength={200} placeholder="Mercado, conta de luz…" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Valor (R$)" htmlFor="se-amount"><Input id="se-amount" name="amount" inputMode="decimal" required /></Field>
        <Field label="Data" htmlFor="se-date"><Input id="se-date" name="spentOn" type="date" defaultValue={today} max={today} /></Field>
      </div>
      <p className="text-xs text-muted">Pago por: <strong>você</strong>. Cada pessoa registra o que ela mesma pagou.</p>
      <Field label="Como dividir" htmlFor="se-mode">
        <Select id="se-mode" name="mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="equal">Igualmente</option>
          <option value="exact">Valores exatos</option>
          <option value="percent">Percentuais</option>
        </Select>
      </Field>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-medium">Participantes</legend>
        {members.map((m) => (
          <div key={m.id} className="flex items-center gap-3 text-sm">
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" name="members" value={m.id} checked={selected.includes(m.id)} onChange={() => toggle(m.id)} className="size-4 accent-[var(--color-gold)]" />
              {m.name}{m.id === meId ? " (você)" : ""}
            </label>
            {mode !== "equal" && selected.includes(m.id) ? (
              <Input aria-label={`${mode === "exact" ? "Valor" : "Percentual"} de ${m.name}`} name={`v_${m.id}`} inputMode="decimal" className="h-8 w-28"
                placeholder={mode === "exact" ? "R$" : "%"} required />
            ) : null}
          </div>
        ))}
      </fieldset>
      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <Alert tone="success">{state.message}</Alert> : null}
      </div>
      <Button type="submit" disabled={pending || selected.length === 0}>{pending ? "Salvando…" : "Registrar despesa"}</Button>
    </form>
  );
}
