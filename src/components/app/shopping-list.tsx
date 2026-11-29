"use client";

import { useActionState } from "react";
import { Archive, Circle, CircleCheck, Eraser, X } from "lucide-react";
import { addItemsAction, archiveListAction, clearCheckedAction, removeItemAction, toggleItemAction } from "@/app/app/compras/actions";
import type { ActionState } from "@/app/app/actions";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";

export interface ShoppingItemView {
  id: string;
  name: string;
  quantity: string | null;
  unit: string | null;
  category: string | null;
  checked: boolean;
  by: string | null;
}

function Msg({ s }: { s: ActionState }) {
  return (
    <div aria-live="polite">
      {s.error ? <Alert tone="danger">{s.error}</Alert> : null}
      {s.ok && s.message ? <p className="text-xs text-muted">{s.message}</p> : null}
    </div>
  );
}

const qty = (i: ShoppingItemView) => (i.quantity ? `${Number(i.quantity).toLocaleString("pt-BR")}${i.unit ? ` ${i.unit}` : "×"}` : null);

function Item({ item, canEdit }: { item: ShoppingItemView; canEdit: boolean }) {
  const [ts, toggle, toggling] = useActionState(toggleItemAction, {});
  const [rs, remove] = useActionState(removeItemAction, {});
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        <form action={toggle}>
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="checked" value={String(!item.checked)} />
          <button disabled={!canEdit || toggling} aria-pressed={item.checked} aria-label={item.checked ? `Desmarcar ${item.name}` : `Marcar ${item.name} como comprado`}
            className="text-muted hover:text-gold disabled:opacity-60">
            {item.checked ? <CircleCheck className="size-5 text-success" /> : <Circle className="size-5" />}
          </button>
        </form>
        <span className={`min-w-0 flex-1 break-words text-sm ${item.checked ? "text-subtle line-through" : ""}`}>
          {item.name}
          {qty(item) ? <span className="ml-2 text-xs text-muted">{qty(item)}</span> : null}
          {item.checked && item.by ? <span className="ml-2 text-xs text-subtle">· {item.by}</span> : null}
        </span>
        {canEdit ? (
          <form action={remove}>
            <input type="hidden" name="id" value={item.id} />
            <button className="text-subtle hover:text-danger" aria-label={`Remover ${item.name}`}><X className="size-4" /></button>
          </form>
        ) : null}
      </div>
      <Msg s={ts} />
      <Msg s={rs} />
    </li>
  );
}

export function ShoppingList({ listId, items, canEdit, canArchive }: { listId: string; items: ShoppingItemView[]; canEdit: boolean; canArchive: boolean }) {
  const [as, add, adding] = useActionState(addItemsAction, {});
  const [cs, clear] = useActionState(clearCheckedAction, {});
  const [ar, archive] = useActionState(archiveListAction, {});
  const open = items.filter((i) => !i.checked);
  const done = items.filter((i) => i.checked);
  const groups = [...new Set(open.map((i) => i.category ?? ""))];

  return (
    <div className="space-y-4">
      {canEdit ? (
        <form action={add} className="space-y-1" key={items.length}>
          <input type="hidden" name="listId" value={listId} />
          <div className="flex gap-2">
            <label className="sr-only" htmlFor={`add-${listId}`}>Adicionar itens</label>
            <Input id={`add-${listId}`} name="text" required maxLength={2000} placeholder="Ex.: 2 kg arroz, leite x2, café" autoComplete="off" />
            <Button disabled={adding}>{adding ? "…" : "Adicionar"}</Button>
          </div>
          <p className="text-xs text-subtle">Separe por vírgula. Item que já está na lista não duplica.</p>
          <Msg s={as} />
        </form>
      ) : <Badge>Somente leitura</Badge>}

      {open.length ? (
        groups.map((g) => (
          <div key={g || "sem"}>
            {groups.length > 1 ? <p className="text-xs font-medium uppercase tracking-wide text-subtle">{g || "Outros"}</p> : null}
            <ul className="divide-y divide-border">{open.filter((i) => (i.category ?? "") === g).map((i) => <Item key={i.id} item={i} canEdit={canEdit} />)}</ul>
          </div>
        ))
      ) : <p className="text-sm text-muted">Tudo comprado. 🎉</p>}

      {done.length ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted">Comprados ({done.length})</summary>
          <ul className="divide-y divide-border">{done.map((i) => <Item key={i.id} item={i} canEdit={canEdit} />)}</ul>
          {canEdit ? (
            <form action={clear} className="mt-2">
              <input type="hidden" name="listId" value={listId} />
              <Button size="sm" variant="secondary"><Eraser />Limpar comprados</Button>
              <Msg s={cs} />
            </form>
          ) : null}
        </details>
      ) : null}

      {canArchive ? (
        <form action={archive}>
          <input type="hidden" name="listId" value={listId} />
          <button className="flex items-center gap-1 text-xs text-subtle hover:text-danger"><Archive className="size-3.5" />Arquivar lista</button>
          <Msg s={ar} />
        </form>
      ) : null}
    </div>
  );
}
