"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import type { FormState } from "@/app/super-admin/occ-actions";

/**
 * Formulário padrão do Control Center: estado de envio, mensagem anunciada (aria-live), aviso de alterações não
 * salvas e, quando `confirm`, campo "CONFIRMAR" obrigatório para ações sensíveis.
 */
export function ActionForm({ action, children, submit, confirm, className, tour, resetOnOk }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  children: ReactNode;
  submit: string;
  confirm?: string;
  className?: string;
  tour?: string;
  resetOnOk?: boolean;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});
  // "Alterado" vale até o próximo resultado de sucesso (comparação por identidade do estado, sem setState em effect).
  const [dirtySince, setDirtySince] = useState<FormState | null>(null);
  const dirty = dirtySince !== null && !(state !== dirtySince && state.ok);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && resetOnOk) ref.current?.reset();
  }, [state, resetOnOk]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return (
    <form ref={ref} action={formAction} onChange={() => setDirtySince(state)} className={className ?? "space-y-3"} data-tour={tour}>
      {children}
      {confirm !== undefined ? (
        <label className="grid gap-1 text-sm">
          <span className="text-muted">{confirm || "Ação sensível."} Digite <strong className="text-fg">CONFIRMAR</strong>.</span>
          <input name="confirm" required autoComplete="off" className="h-10 rounded-lg border border-border bg-bg px-3" />
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="h-9 rounded-lg bg-gold px-4 text-sm font-medium text-on-gold disabled:opacity-60">{pending ? "Salvando…" : submit}</button>
        {dirty && !pending ? <span className="text-xs text-subtle">Alterações não salvas</span> : null}
        <p aria-live="polite" className={`text-sm ${state.error ? "text-danger" : "text-success"}`}>{state.error ?? state.ok ?? ""}</p>
      </div>
    </form>
  );
}

export const inputCls = "h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm";
export function F({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-muted">{label}</span>
      {children}
      {hint ? <span className="text-xs text-subtle">{hint}</span> : null}
    </label>
  );
}
