"use client";

import { useActionState, useState } from "react";
import { moveOpportunityAction } from "@/app/app/crm/actions";
import { Alert, Button, Input } from "@/components/ui/primitives";

/**
 * Mover oportunidade de estágio por seletor (acessível por teclado, sem arrastar).
 * Estágio "perdido" pede o motivo antes de confirmar.
 */
export function CrmStageSelect({
  id, title, stageId, stages,
}: { id: string; title: string; stageId: string; stages: { id: string; name: string; outcome: "open" | "won" | "lost" }[] }) {
  const [state, action, pending] = useActionState(moveOpportunityAction, {});
  const [target, setTarget] = useState(stageId);
  const chosen = stages.find((s) => s.id === target);
  const changed = target !== stageId;
  const selectId = `stage-${id}`;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <div className="flex items-center gap-2">
        <label htmlFor={selectId} className="sr-only">Estágio de {title}</label>
        <select
          id={selectId}
          name="stageId"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-xs text-fg focus:border-gold focus:outline-none"
        >
          {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {changed && chosen?.outcome !== "lost" ? <Button size="sm" variant="secondary" disabled={pending}>Mover</Button> : null}
      </div>
      {changed && chosen?.outcome === "lost" ? (
        <div className="flex items-center gap-2">
          <Input aria-label={`Motivo da perda de ${title}`} name="lostReason" required maxLength={500} placeholder="Motivo da perda" className="h-8 text-xs" />
          <Button size="sm" variant="danger" disabled={pending}>Confirmar</Button>
        </div>
      ) : null}
      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      </div>
    </form>
  );
}
