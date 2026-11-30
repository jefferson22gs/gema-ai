"use client";

import { useActionState } from "react";
import { saveRouteAction, type RouteFormState } from "@/app/super-admin/ia/actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui/primitives";

export function RouteForm({ agents }: { agents: { key: string; label: string }[] }) {
  const AGENTS: [string, string][] = [["*", "Todos (padrão)"], ...agents.map((a): [string, string] => [a.key, a.label])];
  const [state, action, pending] = useActionState<RouteFormState, FormData>(saveRouteAction, {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Agente" htmlFor="rt-agent"><Select id="rt-agent" name="agent" defaultValue="*">{AGENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Tarefa" htmlFor="rt-task">
          <Select id="rt-task" name="task_kind" defaultValue="*">
            <option value="*">Todas</option><option value="chat">Conversa</option><option value="multimodal">Imagem/áudio/PDF</option>
            <option value="copilot">Copiloto</option><option value="extraction">Extração</option><option value="summary">Resumo</option>
          </Select>
        </Field>
        <Field label="Modelo" htmlFor="rt-model"><Input id="rt-model" name="model" required placeholder="gemini-flash-latest" /></Field>
        <Field label="US$ / 1M tokens de entrada" htmlFor="rt-in"><Input id="rt-in" name="in" inputMode="decimal" placeholder="padrão do ambiente" /></Field>
        <Field label="US$ / 1M tokens de saída" htmlFor="rt-out"><Input id="rt-out" name="out" inputMode="decimal" placeholder="padrão do ambiente" /></Field>
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="active" defaultChecked className="size-4 accent-[var(--color-gold)]" />Ativa</label>
      </div>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}
      <Button disabled={pending}>{pending ? "Salvando…" : "Salvar rota"}</Button>
    </form>
  );
}
