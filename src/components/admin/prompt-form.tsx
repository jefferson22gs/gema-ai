"use client";

import { useActionState } from "react";
import { publishPromptAction, type AdminState } from "@/app/super-admin/configuracoes/actions";
import { Alert, Button, Field, Select, Textarea } from "@/components/ui/primitives";

export function PromptForm({ agents }: { agents: { key: string; label: string }[] }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(publishPromptAction, {});
  return (
    <form action={action} className="space-y-3">
      <Field label="Agente" htmlFor="pf-agent">
        <Select id="pf-agent" name="agent">{agents.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
      </Field>
      <Field label="Orientação adicional" htmlFor="pf-text" hint="Complementa as regras fixas de segurança; não as substitui. Até 2000 caracteres.">
        <Textarea id="pf-text" name="instructions" rows={4} maxLength={2000} required />
      </Field>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}
      <Button disabled={pending}>{pending ? "Publicando…" : "Publicar nova versão"}</Button>
    </form>
  );
}
