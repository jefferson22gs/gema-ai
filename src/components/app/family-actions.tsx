"use client";

import { useActionState } from "react";
import { Trash2 } from "lucide-react";
import { confirmSettlementAction, deleteExpenseAction, recordSettlementAction } from "@/app/app/familia/actions";
import { Alert, Button, Input } from "@/components/ui/primitives";

export function SettleButton({ to, cents, label }: { to: string; cents: number; label: string }) {
  const [state, action, pending] = useActionState(recordSettlementAction, {});
  if (state.ok) return <p className="text-xs text-muted">{state.message}</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="to" value={to} />
      <label className="sr-only" htmlFor={`st-${to}`}>Valor pago a {label}</label>
      <Input id={`st-${to}`} name="amount" inputMode="decimal" defaultValue={(cents / 100).toFixed(2).replace(".", ",")} className="h-8 w-28" />
      <Input aria-label="Observação" name="note" maxLength={200} placeholder="Pix, dinheiro…" className="h-8 w-32" />
      <Button size="sm" variant="secondary" disabled={pending}>Registrar pagamento</Button>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
    </form>
  );
}

export function ConfirmSettlement({ id }: { id: string }) {
  const [state, action, pending] = useActionState(confirmSettlementAction, {});
  if (state.ok) return <span className="text-xs text-success">Confirmado</span>;
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <Button size="sm" disabled={pending}>Confirmar recebimento</Button>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
    </form>
  );
}

export function DeleteExpense({ id, label }: { id: string; label: string }) {
  const [state, action] = useActionState(deleteExpenseAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <button className="text-subtle hover:text-danger" aria-label={`Excluir ${label}`}><Trash2 className="size-4" /></button>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
    </form>
  );
}
