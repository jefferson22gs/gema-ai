"use client";

import { useActionState } from "react";
import { deleteRuleAction, runRuleNowAction, simulateRuleAction, toggleRuleAction } from "@/app/app/automacoes/regras/actions";
import { RuleSimulationResult } from "@/components/app/rule-simulation";
import { Alert, Button } from "@/components/ui/primitives";

/** Ações rápidas de uma regra salva: simular (dry-run), executar agora, pausar/ativar, remover. */
export function RuleControls({ id, enabled, name }: { id: string; enabled: boolean; name: string }) {
  const [sim, simulate, simulating] = useActionState(simulateRuleAction, {});
  const [run, runNow, running] = useActionState(runRuleNowAction, {});
  const [tg, toggle, toggling] = useActionState(toggleRuleAction, {});
  const [del, remove, removing] = useActionState(deleteRuleAction, {});
  const error = sim.error ?? run.error ?? tg.error ?? del.error;
  const ok = run.ok ? run.message : tg.ok ? tg.message : del.ok ? del.message : undefined;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label={`Ações da regra ${name}`}>
        <form action={simulate}><input type="hidden" name="id" value={id} /><Button size="sm" variant="secondary" disabled={simulating}>{simulating ? "Simulando…" : "Simular"}</Button></form>
        <form action={runNow}><input type="hidden" name="id" value={id} /><Button size="sm" variant="secondary" disabled={running || !enabled}>{running ? "Executando…" : "Executar agora"}</Button></form>
        <form action={toggle}><input type="hidden" name="id" value={id} /><input type="hidden" name="enable" value={String(!enabled)} /><Button size="sm" variant="ghost" disabled={toggling}>{enabled ? "Pausar" : "Ativar"}</Button></form>
        <form action={remove} onSubmit={(e) => { if (!confirm(`Remover a regra “${name}” e seu histórico?`)) e.preventDefault(); }}>
          <input type="hidden" name="id" value={id} /><Button size="sm" variant="ghost" disabled={removing}>Remover</Button>
        </form>
      </div>
      <div aria-live="polite">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {ok ? <Alert tone="success">{ok}</Alert> : null}
        {sim.ok ? <RuleSimulationResult message={sim.message} items={sim.items ?? []} /> : null}
      </div>
    </div>
  );
}
