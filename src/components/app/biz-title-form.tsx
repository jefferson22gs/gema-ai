"use client";

import { useActionState, useState } from "react";
import { createTitleAction } from "@/app/app/empresa/financeiro/actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui/primitives";

const REVENUE = new Set(["gross_revenue", "financial_income"]);

/** Lançamento de título a pagar/receber. Categorias filtradas pelo tipo; competência padrão = vencimento. */
export function BizTitleForm({
  today, categories, costCenters, accounts,
}: {
  today: string;
  categories: { id: string; name: string; group: string }[];
  costCenters: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState(createTitleAction, {});
  const [kind, setKind] = useState<"payable" | "receivable">("payable");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [last, setLast] = useState(state);
  if (state !== last) {
    setLast(state);
    if (state.ok) setKey(crypto.randomUUID());
  }
  const cats = categories.filter((c) => REVENUE.has(c.group) === (kind === "receivable"));

  return (
    <form action={action} className="space-y-4" key={key}>
      <input type="hidden" name="idempotencyKey" value={key} />
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-muted">Tipo</legend>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="radio" name="kind" value="payable" checked={kind === "payable"} onChange={() => setKind("payable")} />A pagar</label>
          <label className="flex items-center gap-2"><input type="radio" name="kind" value="receivable" checked={kind === "receivable"} onChange={() => setKind("receivable")} />A receber</label>
        </div>
      </fieldset>
      <Field label="Descrição" htmlFor="bt-desc"><Input id="bt-desc" name="description" required maxLength={200} /></Field>
      <Field label={kind === "payable" ? "Fornecedor" : "Cliente"} htmlFor="bt-cp"><Input id="bt-cp" name="counterpartyName" maxLength={160} /></Field>
      {kind === "receivable" && accounts.length ? (
        <Field label="Cliente do CRM (opcional)" htmlFor="bt-acc">
          <Select id="bt-acc" name="crmAccountId" defaultValue=""><option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        </Field>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Valor (R$)" htmlFor="bt-amount"><Input id="bt-amount" name="amount" inputMode="decimal" required /></Field>
        <Field label="Documento" htmlFor="bt-doc"><Input id="bt-doc" name="documentRef" maxLength={60} placeholder="NF, boleto…" /></Field>
        <Field label="Vencimento" htmlFor="bt-due"><Input id="bt-due" name="dueDate" type="date" required defaultValue={today} /></Field>
        <Field label="Competência" htmlFor="bt-comp" hint="Vazio = vencimento"><Input id="bt-comp" name="competenceDate" type="date" /></Field>
      </div>
      <Field label="Categoria" htmlFor="bt-cat">
        <Select id="bt-cat" name="categoryId" defaultValue=""><option value="">Sem categoria</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      </Field>
      <Field label="Centro de custo" htmlFor="bt-cc">
        <Select id="bt-cc" name="costCenterId" defaultValue=""><option value="">Sem centro de custo</option>{costCenters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      </Field>
      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <Alert tone="success">{state.message}</Alert> : null}
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Salvando…" : "Lançar título"}</Button>
    </form>
  );
}
