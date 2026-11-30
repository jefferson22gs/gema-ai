"use client";

import { useActionState } from "react";
import { refreshInsightsAction } from "@/app/app/insights/actions";
import { Alert, Button } from "@/components/ui/primitives";

export function InsightRefresh() {
  const [state, action, pending] = useActionState(refreshInsightsAction, {});
  return (
    <form action={action} className="flex flex-col items-end gap-2">
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>{pending ? "Calculando…" : "Atualizar insights"}</Button>
      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <p className="text-xs text-muted">{state.message}</p> : null}
      </div>
    </form>
  );
}
