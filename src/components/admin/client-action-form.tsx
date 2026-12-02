"use client";

import { useActionState, useRef } from "react";
import { clientAction, type ClientActionState } from "@/app/super-admin/clientes/actions";

const META: Record<string, { label: string; tone: "danger" | "normal"; days?: [number, number, number]; help: string }> = {
  extend_trial: { label: "Estender teste", tone: "normal", days: [1, 90, 7], help: "Soma dias ao fim do teste. Não gera cobrança." },
  grant_comp: { label: "Conceder cortesia", tone: "normal", days: [1, 365, 30], help: "Acesso completo sem cobrança pelo prazo. Não conta como receita." },
  revoke_comp: { label: "Revogar cortesia", tone: "danger", help: "Encerra a cortesia agora; a conta volta à situação da assinatura." },
  suspend: { label: "Suspender conta", tone: "danger", help: "Bloqueia os recursos da assinatura. O titular continua acessando os próprios dados." },
  reactivate: { label: "Reativar conta", tone: "normal", help: "Remove a suspensão administrativa." },
  revoke_sessions: { label: "Revogar sessões", tone: "danger", help: "Desconecta o titular de todos os aparelhos." },
};

/** Ação sensível: diálogo com justificativa e confirmação digitada; resultado anunciado (aria-live). */
export function ClientActionButton({ action, userId, disabled }: { action: string; userId: string; disabled?: boolean }) {
  const meta = META[action];
  const ref = useRef<HTMLDialogElement>(null);
  const [state, formAction, pending] = useActionState<ClientActionState, FormData>(clientAction, {});
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => ref.current?.showModal()}
        className={`inline-flex h-9 items-center rounded-lg border px-3 text-sm disabled:opacity-40 ${meta.tone === "danger" ? "border-danger/40 text-danger hover:bg-danger-soft" : "border-border text-fg hover:bg-surface-2"}`}>
        {meta.label}
      </button>
      <dialog ref={ref} aria-labelledby={`dlg-${action}`} className="m-auto w-[min(460px,calc(100vw-32px))] rounded-2xl border border-border bg-bg-elevated p-0 text-fg shadow-card backdrop:bg-black/60">
        <form action={formAction} className="space-y-4 p-5">
          <input type="hidden" name="action" value={action} />
          <input type="hidden" name="userId" value={userId} />
          <h2 id={`dlg-${action}`} className="text-base font-semibold">{meta.label}</h2>
          <p className="text-sm text-muted">{meta.help}</p>
          {meta.days ? (
            <label className="grid gap-1 text-sm"><span className="text-muted">Dias</span>
              <input name="days" type="number" min={meta.days[0]} max={meta.days[1]} defaultValue={meta.days[2]} required className="h-10 rounded-lg border border-border bg-bg px-3" />
            </label>
          ) : null}
          <label className="grid gap-1 text-sm"><span className="text-muted">Justificativa (fica na auditoria)</span>
            <textarea name="reason" required minLength={10} maxLength={300} rows={3} className="rounded-lg border border-border bg-bg px-3 py-2" placeholder="Ex.: cliente pediu prazo para testar o WhatsApp" />
          </label>
          <label className="grid gap-1 text-sm"><span className="text-muted">Digite <strong className="text-fg">CONFIRMAR</strong> para prosseguir</span>
            <input name="confirm" required autoComplete="off" className="h-10 rounded-lg border border-border bg-bg px-3" />
          </label>
          <p aria-live="polite" className={state.error ? "text-sm text-danger" : "text-sm text-success"}>{state.error ?? state.ok ?? ""}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className="h-9 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg">{state.ok ? "Fechar" : "Cancelar"}</button>
            {state.ok ? null : <button type="submit" disabled={pending} className="h-9 rounded-lg bg-gold px-3 text-sm font-medium text-on-gold disabled:opacity-60">{pending ? "Aplicando…" : "Aplicar"}</button>}
          </div>
        </form>
      </dialog>
    </>
  );
}
