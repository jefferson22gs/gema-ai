"use client";

import { useActionState, useState } from "react";
import { registerPaymentAction } from "@/app/app/empresa/financeiro/actions";
import { Alert, Button, Input } from "@/components/ui/primitives";

/** Baixa de título: vazio = quita o saldo; valor menor = baixa parcial. Chave de idempotência evita baixa dupla. */
export function BizPaymentForm({ id, label, openCents, today, kind }: { id: string; label: string; openCents: number; today: string; kind: "payable" | "receivable" }) {
  const [state, action, pending] = useActionState(registerPaymentAction, {});
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [last, setLast] = useState(state);
  if (state !== last) {
    setLast(state);
    if (state.ok) { setKey(crypto.randomUUID()); setOpen(false); }
  }
  const verb = kind === "payable" ? "Pagar" : "Receber";
  if (!open) {
    return (
      <span className="inline-flex flex-col items-end gap-1">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)} aria-label={`${verb} ${label}`}>{verb}</Button>
        {state.ok && state.message ? <span aria-live="polite" className="text-[11px] text-success">{state.message}</span> : null}
      </span>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <Input aria-label={`Valor da baixa de ${label} (vazio = saldo total)`} name="amount" inputMode="decimal" className="h-8 w-28"
        placeholder={(openCents / 100).toFixed(2).replace(".", ",")} />
      <Input aria-label={`Data do pagamento de ${label}`} name="paidOn" type="date" defaultValue={today} className="h-8 w-36" />
      <select aria-label="Forma de pagamento" name="method" defaultValue="pix" className="h-8 rounded-md border border-border bg-surface px-2 text-xs">
        <option value="pix">Pix</option><option value="boleto">Boleto</option><option value="transfer">Transferência</option>
        <option value="card">Cartão</option><option value="cash">Dinheiro</option><option value="other">Outro</option>
      </select>
      <Button size="sm" disabled={pending}>Confirmar baixa</Button>
      <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
      <span aria-live="polite" className="w-full text-right">{state.error ? <Alert tone="danger">{state.error}</Alert> : null}</span>
    </form>
  );
}
