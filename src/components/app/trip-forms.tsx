"use client";

import { useActionState } from "react";
import { Circle, CircleCheck, Trash2, X } from "lucide-react";
import {
  addChecklistAction, addItineraryAction, addParticipantAction, createTripAction, deleteTripAction, linkExpenseAction, removeBudgetAction,
  removeChecklistAction, removeItineraryAction, removeParticipantAction, setBudgetAction, toggleChecklistAction, unlinkExpenseAction,
  updateItineraryAction, updateTripAction,
} from "@/app/app/viagens/actions";
import type { ActionState } from "@/app/app/actions";
import { Alert, Badge, Button, Field, Input, Select, Textarea } from "@/components/ui/primitives";

function Msg({ s }: { s: ActionState }) {
  return (
    <div aria-live="polite">
      {s.error ? <Alert tone="danger">{s.error}</Alert> : null}
      {s.ok && s.message ? <p className="text-xs text-success">{s.message}</p> : null}
    </div>
  );
}

export interface TripFormValues {
  id?: string;
  name: string;
  destination: string;
  startsOn: string;
  endsOn: string;
  notes: string | null;
  visibility: "private" | "workspace";
}

export function TripForm({ trip, shared }: { trip?: TripFormValues; shared: boolean }) {
  const [state, action, pending] = useActionState(trip?.id ? updateTripAction : createTripAction, {});
  const p = trip?.id ? `tf-${trip.id}` : "tf-new";
  return (
    <form action={action} className="space-y-3">
      {trip?.id ? <input type="hidden" name="tripId" value={trip.id} /> : null}
      <Field label="Nome" htmlFor={`${p}-name`}><Input id={`${p}-name`} name="name" required maxLength={80} defaultValue={trip?.name} placeholder="Férias de julho" /></Field>
      <Field label="Destino" htmlFor={`${p}-dest`}><Input id={`${p}-dest`} name="destination" required maxLength={120} defaultValue={trip?.destination} placeholder="Salvador, BA" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ida" htmlFor={`${p}-start`}><Input id={`${p}-start`} name="startsOn" type="date" required defaultValue={trip?.startsOn} /></Field>
        <Field label="Volta" htmlFor={`${p}-end`}><Input id={`${p}-end`} name="endsOn" type="date" required defaultValue={trip?.endsOn} /></Field>
      </div>
      <Field label="Observações" htmlFor={`${p}-notes`}><Textarea id={`${p}-notes`} name="notes" rows={2} maxLength={2000} defaultValue={trip?.notes ?? ""} /></Field>
      {shared ? (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" name="private" defaultChecked={trip?.visibility === "private"} className="accent-[var(--gold)]" />
          Privada (só eu e os participantes)
        </label>
      ) : null}
      <Msg s={state} />
      <Button type="submit" disabled={pending}>{pending ? "Salvando…" : trip?.id ? "Salvar viagem" : "Criar viagem"}</Button>
    </form>
  );
}

export function TripDeleteButton({ tripId }: { tripId: string }) {
  const [state, action, pending] = useActionState(deleteTripAction, {});
  return (
    <form action={action} onSubmit={(e) => { if (!confirm("Excluir a viagem? Roteiro, orçamento e checklist serão apagados. Os lançamentos continuam no financeiro.")) e.preventDefault(); }}>
      <input type="hidden" name="tripId" value={tripId} />
      <button className="flex items-center gap-1 text-xs text-subtle hover:text-danger" disabled={pending}><Trash2 className="size-3.5" aria-hidden />Excluir viagem</button>
      <Msg s={state} />
    </form>
  );
}

export function TripParticipants({
  tripId, participants, candidates, canManage, selfId,
}: { tripId: string; participants: { userId: string; name: string | null }[]; candidates: { userId: string; name: string | null }[]; canManage: boolean; selfId: string }) {
  const [as, add, adding] = useActionState(addParticipantAction, {});
  const [rs, remove] = useActionState(removeParticipantAction, {});
  return (
    <div className="space-y-3">
      {participants.length ? (
        <ul className="flex flex-wrap gap-2">
          {participants.map((p) => (
            <li key={p.userId} className="flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 text-xs">
              {p.name ?? "Membro"}
              {canManage || p.userId === selfId ? (
                <form action={remove}>
                  <input type="hidden" name="tripId" value={tripId} />
                  <input type="hidden" name="userId" value={p.userId} />
                  <button aria-label={p.userId === selfId ? "Sair da viagem" : `Remover ${p.name ?? "participante"}`} className="text-subtle hover:text-danger"><X className="size-3.5" /></button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">Nenhum participante além de quem criou.</p>}
      <Msg s={rs} />
      {canManage && candidates.length ? (
        <form action={add} className="flex gap-2">
          <input type="hidden" name="tripId" value={tripId} />
          <label htmlFor={`tp-${tripId}`} className="sr-only">Adicionar participante</label>
          <Select id={`tp-${tripId}`} name="userId" required defaultValue="">
            <option value="" disabled>Adicionar membro…</option>
            {candidates.map((c) => <option key={c.userId} value={c.userId}>{c.name ?? "Membro"}</option>)}
          </Select>
          <Button size="sm" disabled={adding}>Adicionar</Button>
        </form>
      ) : null}
      <Msg s={as} />
    </div>
  );
}

export interface ItineraryView {
  id: string;
  day: string;
  startsAt: string | null;
  title: string;
  place: string | null;
  notes: string | null;
}

function ItineraryRow({ item, days, canEdit }: { item: ItineraryView; days: { value: string; label: string }[]; canEdit: boolean }) {
  const [us, update, updating] = useActionState(updateItineraryAction, {});
  const [rs, remove] = useActionState(removeItineraryAction, {});
  return (
    <li className="py-2">
      <div className="flex items-start gap-3">
        <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-muted">{item.startsAt ?? "—"}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{item.title}</p>
          {item.place ? <p className="text-xs text-muted">{item.place}</p> : null}
          {item.notes ? <p className="mt-0.5 whitespace-pre-line text-xs text-subtle">{item.notes}</p> : null}
          {canEdit ? (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-gold hover:underline">Editar</summary>
              <form action={update} className="mt-2 grid gap-2 sm:grid-cols-2">
                <input type="hidden" name="id" value={item.id} />
                <ItineraryFields prefix={`it-${item.id}`} days={days} values={item} />
                <div className="sm:col-span-2"><Msg s={us} /><Button size="sm" variant="secondary" disabled={updating}>Salvar</Button></div>
              </form>
            </details>
          ) : null}
        </div>
        {canEdit ? (
          <form action={remove}>
            <input type="hidden" name="id" value={item.id} />
            <button aria-label={`Remover ${item.title}`} className="text-subtle hover:text-danger"><X className="size-4" /></button>
          </form>
        ) : null}
      </div>
      <Msg s={rs} />
    </li>
  );
}

function ItineraryFields({ prefix, days, values }: { prefix: string; days: { value: string; label: string }[]; values?: Partial<ItineraryView> }) {
  return (
    <>
      <Field label="Dia" htmlFor={`${prefix}-day`}>
        <Select id={`${prefix}-day`} name="day" defaultValue={values?.day ?? days[0]?.value}>
          {days.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </Select>
      </Field>
      <Field label="Horário (opcional)" htmlFor={`${prefix}-time`}><Input id={`${prefix}-time`} name="startsAt" type="time" defaultValue={values?.startsAt ?? ""} /></Field>
      <Field label="Atividade" htmlFor={`${prefix}-title`}><Input id={`${prefix}-title`} name="title" required maxLength={120} defaultValue={values?.title} placeholder="Passeio de barco" /></Field>
      <Field label="Local" htmlFor={`${prefix}-place`}><Input id={`${prefix}-place`} name="place" maxLength={160} defaultValue={values?.place ?? ""} /></Field>
      <div className="sm:col-span-2">
        <Field label="Observação" htmlFor={`${prefix}-notes`}><Textarea id={`${prefix}-notes`} name="notes" rows={2} maxLength={1000} defaultValue={values?.notes ?? ""} /></Field>
      </div>
    </>
  );
}

export function TripItinerary({ tripId, days, items, canEdit }: { tripId: string; days: { value: string; label: string }[]; items: ItineraryView[]; canEdit: boolean }) {
  const [state, action, pending] = useActionState(addItineraryAction, {});
  return (
    <div className="space-y-4">
      {days.map((d) => {
        const list = items.filter((i) => i.day === d.value);
        return (
          <section key={d.value} aria-label={d.label}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-subtle">{d.label}</h3>
            {list.length ? <ul className="divide-y divide-border">{list.map((i) => <ItineraryRow key={i.id} item={i} days={days} canEdit={canEdit} />)}</ul>
              : <p className="py-2 text-xs text-muted">Dia livre.</p>}
          </section>
        );
      })}
      {canEdit ? (
        <details className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">Adicionar ao roteiro</summary>
          <form action={action} className="mt-3 grid gap-3 sm:grid-cols-2" key={items.length}>
            <input type="hidden" name="tripId" value={tripId} />
            <ItineraryFields prefix={`it-new-${tripId}`} days={days} />
            <div className="sm:col-span-2"><Msg s={state} /><Button size="sm" disabled={pending}>{pending ? "Salvando…" : "Adicionar"}</Button></div>
          </form>
        </details>
      ) : null}
    </div>
  );
}

export interface BudgetLineView {
  category: string;
  label: string;
  planned: string;
  spent: string;
  remaining: string;
  remainingNegative: boolean;
  percentUsed: number | null;
  status: "unplanned" | "ok" | "warning" | "over";
  hasPlan: boolean;
}

const STATUS_BADGE = {
  ok: { tone: "success", label: "No limite" },
  warning: { tone: "warning", label: "Perto do limite" },
  over: { tone: "danger", label: "Acima do planejado" },
  unplanned: { tone: "neutral", label: "Sem planejamento" },
} as const;

function BudgetRemove({ tripId, category }: { tripId: string; category: string }) {
  const [, action] = useActionState(removeBudgetAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="category" value={category} />
      <button aria-label="Remover planejamento da categoria" className="text-subtle hover:text-danger"><X className="size-3.5" /></button>
    </form>
  );
}

export function TripBudget({
  tripId, lines, categories, canEdit, totals,
}: {
  tripId: string;
  lines: BudgetLineView[];
  categories: { value: string; label: string }[];
  canEdit: boolean;
  totals: { planned: string; spent: string; remaining: string; remainingNegative: boolean; percentUsed: number | null };
}) {
  const [state, action, pending] = useActionState(setBudgetAction, {});
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-lg bg-surface-2 p-3"><dt className="text-[11px] text-muted">Planejado</dt><dd className="text-sm font-semibold tabular-nums">{totals.planned}</dd></div>
        <div className="rounded-lg bg-surface-2 p-3"><dt className="text-[11px] text-muted">Gasto real</dt><dd className="text-sm font-semibold tabular-nums">{totals.spent}</dd></div>
        <div className="rounded-lg bg-surface-2 p-3">
          <dt className="text-[11px] text-muted">Restante</dt>
          <dd className={`text-sm font-semibold tabular-nums ${totals.remainingNegative ? "text-danger" : ""}`}>{totals.remaining}</dd>
        </div>
      </dl>
      {lines.length ? (
        <table className="w-full text-sm">
          <caption className="sr-only">Orçamento por categoria</caption>
          <thead><tr className="text-left text-[11px] text-muted"><th className="py-1 font-medium">Categoria</th><th className="py-1 text-right font-medium">Planejado</th><th className="py-1 text-right font-medium">Real</th><th className="py-1 text-right font-medium">Restante</th><th /></tr></thead>
          <tbody className="divide-y divide-border">
            {lines.map((l) => (
              <tr key={l.category}>
                <td className="py-2">
                  <span className="block">{l.label}</span>
                  <Badge tone={STATUS_BADGE[l.status].tone}>{STATUS_BADGE[l.status].label}{l.percentUsed !== null ? ` · ${l.percentUsed}%` : ""}</Badge>
                </td>
                <td className="py-2 text-right tabular-nums">{l.planned}</td>
                <td className="py-2 text-right tabular-nums">{l.spent}</td>
                <td className={`py-2 text-right tabular-nums ${l.remainingNegative ? "text-danger" : ""}`}>{l.remaining}</td>
                <td className="py-2 pl-2 text-right">{canEdit && l.hasPlan ? <BudgetRemove tripId={tripId} category={l.category} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-xs text-muted">Defina quanto pretende gastar por categoria e vincule os lançamentos da viagem para comparar.</p>}
      {canEdit ? (
        <form action={action} className="flex flex-wrap items-end gap-2" key={lines.length}>
          <input type="hidden" name="tripId" value={tripId} />
          <div className="min-w-40 flex-1">
            <Field label="Categoria" htmlFor={`tb-cat-${tripId}`}>
              <Select id={`tb-cat-${tripId}`} name="category">{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
            </Field>
          </div>
          <div className="w-36">
            <Field label="Planejado (R$)" htmlFor={`tb-val-${tripId}`}><Input id={`tb-val-${tripId}`} name="planned" required inputMode="decimal" placeholder="1.500,00" /></Field>
          </div>
          <Button size="sm" disabled={pending}>Salvar</Button>
          <div className="w-full"><Msg s={state} /></div>
        </form>
      ) : null}
    </div>
  );
}

export interface ExpenseView {
  id: string;
  description: string | null;
  date: string | null;
  amount: string | null;
  categoryLabel: string;
  canUnlink: boolean;
}

function UnlinkButton({ id }: { id: string }) {
  const [state, action] = useActionState(unlinkExpenseAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <button className="text-xs text-subtle hover:text-danger">Desvincular</button>
      <Msg s={state} />
    </form>
  );
}

export function TripExpenses({
  tripId, expenses, linkable, categories, canEdit,
}: {
  tripId: string;
  expenses: ExpenseView[];
  linkable: { id: string; label: string }[];
  categories: { value: string; label: string }[];
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState(linkExpenseAction, {});
  return (
    <div className="space-y-3">
      {expenses.length ? (
        <ul className="divide-y divide-border">
          {expenses.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate">{e.description ?? "Lançamento de outro participante"}</p>
                <p className="text-xs text-muted">{e.categoryLabel}{e.date ? ` · ${e.date}` : ""}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="tabular-nums">{e.amount ?? "—"}</span>
                {e.canUnlink ? <UnlinkButton id={e.id} /> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">Nenhum gasto vinculado ainda.</p>}
      {canEdit ? (
        linkable.length ? (
          <form action={action} className="flex flex-wrap items-end gap-2" key={expenses.length}>
            <input type="hidden" name="tripId" value={tripId} />
            <div className="min-w-48 flex-1">
              <Field label="Lançamento" htmlFor={`te-tx-${tripId}`}>
                <Select id={`te-tx-${tripId}`} name="transactionId" required defaultValue="">
                  <option value="" disabled>Escolha um lançamento…</option>
                  {linkable.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </Select>
              </Field>
            </div>
            <div className="w-44">
              <Field label="Categoria da viagem" htmlFor={`te-cat-${tripId}`}>
                <Select id={`te-cat-${tripId}`} name="category">{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
              </Field>
            </div>
            <Button size="sm" disabled={pending}>Vincular</Button>
            <div className="w-full"><Msg s={state} /></div>
          </form>
        ) : <p className="text-xs text-subtle">Sem lançamentos seus próximos às datas da viagem para vincular. Registre os gastos em Finanças.</p>
      ) : null}
    </div>
  );
}

export interface ChecklistView {
  id: string;
  section: string;
  label: string;
  documentName: string | null;
  documentId: string | null;
  checked: boolean;
  by: string | null;
}

function ChecklistRow({ item, canEdit }: { item: ChecklistView; canEdit: boolean }) {
  const [ts, toggle, toggling] = useActionState(toggleChecklistAction, {});
  const [rs, remove] = useActionState(removeChecklistAction, {});
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        <form action={toggle}>
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="checked" value={String(!item.checked)} />
          <button disabled={!canEdit || toggling} aria-pressed={item.checked} aria-label={item.checked ? `Desmarcar ${item.label}` : `Marcar ${item.label}`} className="text-muted hover:text-gold disabled:opacity-60">
            {item.checked ? <CircleCheck className="size-5 text-success" /> : <Circle className="size-5" />}
          </button>
        </form>
        <span className={`min-w-0 flex-1 break-words text-sm ${item.checked ? "text-subtle line-through" : ""}`}>
          {item.label}
          {item.documentId ? (
            item.documentName
              ? <a href={`/api/documents/${item.documentId}`} className="ml-2 text-xs text-gold hover:underline">{item.documentName}</a>
              : <span className="ml-2 text-xs text-subtle">(documento privado)</span>
          ) : null}
          {item.checked && item.by ? <span className="ml-2 text-xs text-subtle">· {item.by}</span> : null}
        </span>
        {canEdit ? (
          <form action={remove}>
            <input type="hidden" name="id" value={item.id} />
            <button aria-label={`Remover ${item.label}`} className="text-subtle hover:text-danger"><X className="size-4" /></button>
          </form>
        ) : null}
      </div>
      <Msg s={ts} />
      <Msg s={rs} />
    </li>
  );
}

export function TripChecklist({
  tripId, items, sections, documents, suggestions, canEdit,
}: {
  tripId: string;
  items: ChecklistView[];
  sections: { value: string; label: string }[];
  documents: { id: string; name: string }[];
  suggestions: { section: string; label: string }[];
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState(addChecklistAction, {});
  const [ss, suggest] = useActionState(addChecklistAction, {});
  const existing = new Set(items.map((i) => i.label.toLowerCase()));
  const missing = suggestions.filter((s) => !existing.has(s.label.toLowerCase()));
  return (
    <div className="space-y-4">
      {sections.map((s) => {
        const list = items.filter((i) => i.section === s.value);
        if (!list.length) return null;
        const done = list.filter((i) => i.checked).length;
        return (
          <section key={s.value} aria-label={s.label}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-subtle">{s.label} <span className="font-normal">({done}/{list.length})</span></h3>
            <ul className="divide-y divide-border">{list.map((i) => <ChecklistRow key={i.id} item={i} canEdit={canEdit} />)}</ul>
          </section>
        );
      })}
      {!items.length ? <p className="text-xs text-muted">Checklist vazio.</p> : null}
      {canEdit ? (
        <>
          <form action={action} className="grid gap-2 sm:grid-cols-[1fr_9rem]" key={items.length}>
            <input type="hidden" name="tripId" value={tripId} />
            <Field label="Item" htmlFor={`tc-label-${tripId}`}><Input id={`tc-label-${tripId}`} name="label" required maxLength={120} placeholder="Passaporte, carregador…" /></Field>
            <Field label="Seção" htmlFor={`tc-sec-${tripId}`}>
              <Select id={`tc-sec-${tripId}`} name="section" defaultValue="luggage">{sections.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select>
            </Field>
            {documents.length ? (
              <div className="sm:col-span-2">
                <Field label="Documento vinculado (opcional)" htmlFor={`tc-doc-${tripId}`}>
                  <Select id={`tc-doc-${tripId}`} name="documentId" defaultValue="">
                    <option value="">Nenhum</option>
                    {documents.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </Select>
                </Field>
              </div>
            ) : null}
            <div className="sm:col-span-2"><Msg s={state} /><Button size="sm" disabled={pending}>Adicionar</Button></div>
          </form>
          {missing.length ? (
            <div>
              <p className="mb-1 text-xs text-subtle">Sugestões:</p>
              <div className="flex flex-wrap gap-1">
                {missing.map((m) => (
                  <form key={m.label} action={suggest}>
                    <input type="hidden" name="tripId" value={tripId} />
                    <input type="hidden" name="label" value={m.label} />
                    <input type="hidden" name="section" value={m.section} />
                    <button className="rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:bg-surface-2">+ {m.label}</button>
                  </form>
                ))}
              </div>
              <Msg s={ss} />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
