"use client";

import { useActionState, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveProposalAction } from "@/app/app/crm/actions";
import { Alert, Button, Field, Input, Textarea } from "@/components/ui/primitives";
import { formatCents, toCents } from "@/lib/money";
import { formatQuantity, lineTotalCents, parseQuantityMilli } from "@/server/finance/proposal";

interface Row { key: number; description: string; quantity: string; price: string }

const centsToInput = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** Prévia do total da linha (mesma função do servidor); null quando a entrada é inválida. */
function lineOrNull(quantity: string, price: string): number | null {
  const q = parseQuantityMilli(quantity);
  const p = price.trim() === "" ? 0 : toCents(price);
  if (q === null || p === null) return null;
  try {
    return lineTotalCents(q, p);
  } catch {
    return null;
  }
}

/**
 * Editor de proposta em rascunho. A prévia usa a mesma função pura do servidor (src/server/finance/proposal.ts);
 * o total oficial é recalculado e conferido no servidor/banco ao salvar.
 */
export function CrmProposalEditor({
  id, title, validUntil, notes, discountCents, items,
}: {
  id: string;
  title: string;
  validUntil: string;
  notes: string | null;
  discountCents: number;
  items: { description: string; quantity_milli: number; unit_price_cents: number }[];
}) {
  const [state, action, pending] = useActionState(saveProposalAction, {});
  const [seq, setSeq] = useState(items.length + 1);
  const [rows, setRows] = useState<Row[]>(() =>
    (items.length ? items : [{ description: "", quantity_milli: 1000, unit_price_cents: 0 }]).map((it, i) => ({
      key: i, description: it.description, quantity: formatQuantity(Number(it.quantity_milli)), price: it.unit_price_cents ? centsToInput(Number(it.unit_price_cents)) : "",
    })),
  );
  const [discount, setDiscount] = useState(discountCents ? centsToInput(discountCents) : "");

  const preview = useMemo(() => {
    const lines = rows.map((r) => lineOrNull(r.quantity, r.price));
    const valid = lines.every((v) => v !== null);
    const subtotal = lines.reduce<number>((t, v) => t + (v ?? 0), 0);
    const d = discount.trim() === "" ? 0 : toCents(discount);
    return { lines, subtotal, discount: d, total: valid && d !== null && d <= subtotal ? subtotal - d : null };
  }, [rows, discount]);

  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <Field label="Título" htmlFor="pr-title"><Input id="pr-title" name="title" required maxLength={200} defaultValue={title} /></Field>
        <Field label="Válida até" htmlFor="pr-valid"><Input id="pr-valid" name="validUntil" type="date" required defaultValue={validUntil} /></Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-medium text-muted">Itens</legend>
        <div className="hidden grid-cols-[1fr_6rem_8rem_8rem_2rem] gap-2 text-[11px] text-subtle sm:grid" aria-hidden>
          <span>Descrição</span><span>Qtd.</span><span>Preço unit. (R$)</span><span className="text-right">Total</span><span />
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className="grid grid-cols-2 gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_6rem_8rem_8rem_2rem] sm:border-0 sm:p-0">
            <Input aria-label={`Descrição do item ${i + 1}`} name="itemDescription" maxLength={300} value={r.description}
              onChange={(e) => update(r.key, { description: e.target.value })} className="col-span-2 sm:col-span-1" />
            <Input aria-label={`Quantidade do item ${i + 1}`} name="itemQuantity" inputMode="decimal" value={r.quantity}
              onChange={(e) => update(r.key, { quantity: e.target.value })} />
            <Input aria-label={`Preço unitário do item ${i + 1}`} name="itemPrice" inputMode="decimal" value={r.price}
              onChange={(e) => update(r.key, { price: e.target.value })} />
            <span className="self-center text-right text-sm tabular-nums">{preview.lines[i] === null ? "—" : formatCents(preview.lines[i] ?? 0)}</span>
            <button type="button" aria-label={`Remover item ${i + 1}`} className="self-center justify-self-end text-subtle hover:text-danger"
              onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={() => { setRows((rs) => [...rs, { key: seq, description: "", quantity: "1", price: "" }]); setSeq(seq + 1); }}
          disabled={rows.length >= 100}>
          <Plus /> Adicionar item
        </Button>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <Field label="Observações" htmlFor="pr-notes"><Textarea id="pr-notes" name="notes" rows={3} maxLength={4000} defaultValue={notes ?? ""} /></Field>
        <div className="space-y-2">
          <Field label="Desconto (R$)" htmlFor="pr-discount"><Input id="pr-discount" name="discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums">{formatCents(preview.subtotal)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Total</dt><dd className="tabular-nums">{preview.total === null ? "Revise os valores" : formatCents(preview.total)}</dd></div>
          </dl>
        </div>
      </div>

      <div aria-live="polite">
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        {state.ok && state.message ? <Alert tone="success">{state.message}</Alert> : null}
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Salvando…" : "Salvar proposta"}</Button>
    </form>
  );
}
