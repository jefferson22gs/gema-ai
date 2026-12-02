"use client";
import { useActionState } from "react";
import { connectCentralAction } from "@/app/super-admin/whatsapp/actions";
import { Button, Input } from "@/components/ui/primitives";

export function EnginePair({ engine }: { engine: string }) {
  const [state, action, pending] = useActionState(connectCentralAction, {qr:null, code:null, message:""});
  return <form action={action} className="grid gap-2">
    <input name="engine" type="hidden" value={engine} />
    <label>Telefone (opcional, para código)<Input name="phone" inputMode="numeric" /></label>
    <Button type="submit" disabled={pending}>{pending ? 'Solicitando…' : 'Gerar QR / código'}</Button>
    <p aria-live="polite">{state.message}</p>
    {/* eslint-disable-next-line @next/next/no-img-element -- QR efêmero, sem cache de imagens */}
    {state.qr && <img src={state.qr} alt="QR de pareamento do número central" className="size-56 bg-white p-2" />}
    {state.code && <p>Código de pareamento: <code>{state.code}</code></p>}
  </form>;
}
