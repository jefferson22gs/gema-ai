"use client";

import { useActionState } from "react";
import { confirmMfaAction, removeMfaAction, signOutOthersAction, startMfaAction, type MfaState } from "@/app/app/configuracoes/seguranca/actions";
import { Alert, Badge, Button, Field, Input } from "@/components/ui/primitives";

interface Factor { id: string; name: string; createdAt: string }

function Feedback({ state }: { state: MfaState }) {
  return (
    <div aria-live="polite">
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.message ? <Alert tone="success">{state.message}</Alert> : null}
    </div>
  );
}

export function MfaSettings({ factors }: { factors: Factor[] }) {
  const [start, startAction, starting] = useActionState<MfaState, FormData>(startMfaAction, {});
  const [confirm, confirmAction, confirming] = useActionState<MfaState, FormData>(confirmMfaAction, {});
  const [removed, removeAction, removing] = useActionState<MfaState, FormData>(removeMfaAction, {});
  const enrolling = start.enrollment && !confirm.message ? start.enrollment : null;
  return (
    <div className="space-y-5">
      {factors.length ? (
        <ul className="divide-y divide-border text-sm">
          {factors.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 py-2">
              <span>{f.name} <Badge tone="success">ativo</Badge><span className="block text-xs text-subtle">desde {new Date(f.createdAt).toLocaleDateString("pt-BR")}</span></span>
              <form action={removeAction}>
                <input type="hidden" name="factorId" value={f.id} />
                <Button type="submit" variant="secondary" size="sm" disabled={removing}>Remover</Button>
              </form>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">Desativada. Ative para pedir um código do celular a cada novo login.</p>}
      <Feedback state={removed} />

      {enrolling ? (
        <form action={confirmAction} className="space-y-4 rounded-xl border border-border p-4">
          <input type="hidden" name="factorId" value={enrolling.factorId} />
          <p className="text-sm">1. No aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password…), leia o QR:</p>
          {/* QR em SVG gerado pelo Supabase Auth; exibido como imagem (não como HTML). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/svg+xml;utf-8,${encodeURIComponent(enrolling.qrCode)}`} alt="QR code para o aplicativo autenticador" width={180} height={180} className="rounded-lg bg-white p-2" />
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">Não consegue ler o QR? Digite a chave</summary>
            <code className="mt-2 block break-all rounded bg-surface-2 p-2 font-mono">{enrolling.secret}</code>
          </details>
          <Field label="2. Digite o código de 6 dígitos que aparece no aplicativo" htmlFor="mfa-code">
            <Input id="mfa-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required placeholder="123456" />
          </Field>
          <Feedback state={confirm} />
          <Button type="submit" disabled={confirming}>{confirming ? "Confirmando…" : "Ativar"}</Button>
        </form>
      ) : (
        <form action={startAction} className="flex flex-wrap items-end gap-3">
          <Field label="Nome do aparelho" htmlFor="mfa-label"><Input id="mfa-label" name="label" maxLength={40} placeholder="Ex.: Celular" /></Field>
          <Button type="submit" variant="secondary" disabled={starting}>{starting ? "Gerando…" : factors.length ? "Adicionar outro autenticador" : "Ativar verificação em duas etapas"}</Button>
        </form>
      )}
      <Feedback state={start} />
      {confirm.message ? <Feedback state={confirm} /> : null}
    </div>
  );
}

export function SignOutOthers() {
  const [state, action, pending] = useActionState<MfaState, FormData>(signOutOthersAction, {});
  return (
    <form action={action} className="space-y-3">
      <p className="text-sm text-muted">Use se perdeu um aparelho ou entrou em um computador de terceiros. Este aparelho continua conectado.</p>
      <Feedback state={state} />
      <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Encerrando…" : "Encerrar sessões em outros aparelhos"}</Button>
    </form>
  );
}
