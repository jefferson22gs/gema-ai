"use client";

import Link from "next/link";
import { useActionState } from "react";
import { convertInsightAction, dismissInsightAction } from "@/app/app/insights/actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";

export interface InsightCardData {
  id: string;
  title: string;
  explanation: string;
  severity: "info" | "warning" | "critical" | "positive";
  status: "new" | "dismissed" | "converted";
  confidence: number;
  /** Data/hora do cálculo já formatada no timezone do usuário (evita divergência servidor/cliente). */
  computedAtLabel: string;
  taskId: string | null;
  source: { rule: string; formula: string; origin: string; inputs: unknown; result: unknown; computedAt: string };
}

const TONE = { info: "neutral", warning: "warning", critical: "danger", positive: "success" } as const;
const SEVERITY = { info: "Informativo", warning: "Atenção", critical: "Crítico", positive: "Boa notícia" } as const;

/** Card de insight com origem expansível (regra, fórmula, entradas e resultado) e ações. */
export function InsightCard({ i }: { i: InsightCardData }) {
  const [ds, dismiss, dismissing] = useActionState(dismissInsightAction, {});
  const [cs, convert, converting] = useActionState(convertInsightAction, {});
  return (
    <article className="rounded-xl border border-border bg-surface p-4" aria-label={i.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words font-medium">{i.title}</h3>
        <div className="flex flex-wrap gap-1">
          <Badge tone={TONE[i.severity]}>{SEVERITY[i.severity]}</Badge>
          <Badge>confiança {Math.round(i.confidence * 100)}%</Badge>
          {i.status !== "new" ? <Badge>{i.status === "converted" ? "Virou tarefa" : "Dispensado"}</Badge> : null}
        </div>
      </div>
      <p className="mt-2 text-sm text-muted">{i.explanation}</p>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted hover:text-fg">Como foi calculado</summary>
        <dl className="mt-2 space-y-1">
          <div><dt className="inline font-medium">Regra: </dt><dd className="inline"><code>{i.source.rule}</code> ({i.source.origin})</dd></div>
          <div><dt className="inline font-medium">Fórmula: </dt><dd className="inline">{i.source.formula}</dd></div>
          <div><dt className="inline font-medium">Calculado em: </dt><dd className="inline">{i.computedAtLabel}</dd></div>
        </dl>
        <pre className="mt-2 max-h-48 overflow-auto rounded bg-surface-2 p-2 text-[11px]">{JSON.stringify({ entradas: i.source.inputs, resultado: i.source.result }, null, 2)}</pre>
        <p className="mt-1 text-subtle">Valores em centavos. Calculado pelo motor financeiro com os seus registros; não é recomendação de investimento.</p>
      </details>
      {i.status === "new" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <form action={convert}><input type="hidden" name="id" value={i.id} /><Button size="sm" disabled={converting}>{converting ? "Criando…" : "Criar tarefa"}</Button></form>
          <form action={dismiss}><input type="hidden" name="id" value={i.id} /><Button size="sm" variant="ghost" disabled={dismissing}>Dispensar</Button></form>
        </div>
      ) : i.taskId ? <Link href="/app/tarefas" className="mt-3 inline-block text-xs text-gold hover:underline">Ver tarefas</Link> : null}
      <div aria-live="polite" className="mt-2">
        {ds.error ?? cs.error ? <Alert tone="danger">{ds.error ?? cs.error}</Alert> : null}
      </div>
    </article>
  );
}
