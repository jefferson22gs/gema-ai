import type { SimulationState } from "@/app/app/automacoes/regras/actions";
import { Badge } from "@/components/ui/primitives";

const STATUS: Record<string, { label: string; tone: "success" | "neutral" | "warning" | "danger" }> = {
  would_run: { label: "Executaria", tone: "success" },
  condition_false: { label: "Condição falsa", tone: "neutral" },
  already_ran: { label: "Já executada", tone: "neutral" },
  self_loop: { label: "Anti-loop", tone: "warning" },
  max_depth: { label: "Profundidade máxima", tone: "warning" },
  rate_limited: { label: "Limite atingido", tone: "danger" },
};

/** Resultado do dry-run: eventos avaliados, motivo e ações que seriam executadas. */
export function RuleSimulationResult({ message, items }: { message?: string; items: NonNullable<SimulationState["items"]> }) {
  return (
    <section aria-label="Resultado da simulação" className="rounded-lg border border-border bg-surface-2 p-3 text-xs">
      {message ? <p className="mb-2 font-medium text-fg">{message}</p> : null}
      {items.length ? (
        <ul className="space-y-2">
          {items.slice(0, 20).map((i) => (
            <li key={i.eventKey} className="rounded-md border border-border bg-surface p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-all text-[11px] text-subtle">{i.eventKey}</code>
                <Badge tone={STATUS[i.status]?.tone ?? "neutral"}>{STATUS[i.status]?.label ?? i.status}</Badge>
              </div>
              <p className="mt-1 text-muted">{i.reason}{i.formula ? ` Regra: ${i.formula}.` : ""}</p>
              {i.actions.length ? (
                <ul className="mt-1 list-disc pl-4">
                  {i.actions.map((a, n) => <li key={n}><span className="font-medium">{a.label}:</span> {a.title}{a.detail ? <span className="text-muted"> — {a.detail}</span> : null}</li>)}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
