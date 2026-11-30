"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionState } from "@/app/app/actions";
import { Alert, Button } from "@/components/ui/primitives";

/** Botão de ação única (Server Action) com campos ocultos e confirmação opcional. Usado no CRM e no financeiro empresarial. */
export function CrmActionButton({
  action, fields, children, variant = "secondary", confirm, ariaLabel,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  confirm?: string;
  ariaLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className="inline-flex flex-col gap-1"
    >
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Button size="sm" variant={variant} disabled={pending} aria-label={ariaLabel}>{children}</Button>
      <span aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <span className="text-[11px] text-success">{state.message}</span> : null}
      </span>
    </form>
  );
}
