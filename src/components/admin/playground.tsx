"use client";

import { useActionState } from "react";
import { playgroundAction, type PlaygroundState } from "@/app/super-admin/occ-actions";

export function Playground() {
  const [state, action, pending] = useActionState<PlaygroundState, FormData>(playgroundAction, {});
  const r = state.result;
  return (
    <form action={action} className="space-y-3" data-tour="prompt-playground">
      <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">Usuária fictícia “Marina Teste”. Nenhuma ferramenta é executada e nada é gravado em contas reais. As regras obrigatórias de segurança são sempre aplicadas.</p>
      <label className="grid gap-1 text-sm"><span className="text-muted">Orientação a testar (rascunho)</span>
        <textarea name="instructions" rows={4} maxLength={4000} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" placeholder="Ex.: responda em no máximo 3 frases e sempre sugira o próximo passo." />
      </label>
      <label className="grid gap-1 text-sm"><span className="text-muted">Mensagem de teste</span>
        <input name="message" required maxLength={1000} className="h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm" placeholder="Quanto gastei este mês com mercado?" />
      </label>
      <button type="submit" disabled={pending} className="h-9 rounded-lg bg-gold px-4 text-sm font-medium text-on-gold disabled:opacity-60">{pending ? "Testando…" : "Testar no playground"}</button>
      <p aria-live="polite" className={`text-sm ${state.error ? "text-danger" : "text-success"}`}>{state.error ?? state.ok ?? ""}</p>
      {r ? (
        <div className="space-y-3 rounded-xl border border-border p-4 text-sm">
          <p className="whitespace-pre-wrap">{r.answer || "(sem texto)"}</p>
          <dl className="grid grid-cols-2 gap-2 text-xs text-muted sm:grid-cols-3">
            <div><dt className="text-subtle">Modelo</dt><dd>{r.model}</dd></div>
            <div><dt className="text-subtle">Tempo</dt><dd>{r.latencyMs} ms</dd></div>
            <div><dt className="text-subtle">Tokens</dt><dd>{r.inputTokens} entrada · {r.outputTokens} saída</dd></div>
            <div><dt className="text-subtle">Custo estimado</dt><dd>US$ {r.estimatedCostUsd.toFixed(6)}</dd></div>
            <div className="col-span-2"><dt className="text-subtle">Ferramentas pedidas</dt><dd>{r.toolsRequested.join(", ") || "nenhuma"}</dd></div>
          </dl>
          <ul className="list-disc space-y-1 pl-5 text-xs">{r.validation.map((v) => <li key={v}>{v}</li>)}</ul>
        </div>
      ) : null}
    </form>
  );
}
