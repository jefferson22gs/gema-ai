"use client";

import { transferAction } from "@/app/app/financas/actions";
import { ActionForm } from "@/components/app/action-form";
import { Field, Input, Select } from "@/components/ui/primitives";

export function TransferForm({ accounts, today }: { accounts: { id: string; name: string }[]; today: string }) {
  return (
    <ActionForm
      action={async (state, form) => {
        // Chave por envio: retry do mesmo envio não duplica as duas pernas.
        form.set("idempotencyKey", `transfer:${crypto.randomUUID()}`);
        return transferAction(state, form);
      }}
      submitLabel="Registrar transferência"
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="De" htmlFor="tr-from">
          <Select id="tr-from" name="fromId" required defaultValue={accounts[0]?.id}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Para" htmlFor="tr-to">
          <Select id="tr-to" name="toId" required defaultValue={accounts[1]?.id}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Valor (R$)" htmlFor="tr-amount"><Input id="tr-amount" name="amount" inputMode="decimal" required placeholder="500,00" /></Field>
        <Field label="Data" htmlFor="tr-date"><Input id="tr-date" name="date" type="date" defaultValue={today} required /></Field>
      </div>
      <Field label="Descrição (opcional)" htmlFor="tr-desc"><Input id="tr-desc" name="description" maxLength={200} /></Field>
    </ActionForm>
  );
}
