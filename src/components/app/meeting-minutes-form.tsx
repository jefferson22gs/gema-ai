"use client";

import { useActionState } from "react";
import { createMinutesTasksAction, previewMinutesAction, type MinutesState } from "@/app/app/tarefas/reuniao/actions";
import { Alert, Badge, Button, Field, Input, Textarea } from "@/components/ui/primitives";

const fmt = (d: string) => d.split("-").reverse().join("/");

export function MeetingMinutesForm() {
  const [prev, previewAction, previewing] = useActionState<MinutesState, FormData>(previewMinutesAction, {});
  const [res, createAction, creating] = useActionState<MinutesState, FormData>(createMinutesTasksAction, {});
  const p = prev.preview;
  return (
    <div className="space-y-6">
      <form action={previewAction} className="space-y-4">
        <Field label="Título da reunião (opcional)" htmlFor="m-title">
          <Input id="m-title" name="title" maxLength={120} defaultValue={prev.title} placeholder="Ex.: Planejamento de dezembro" />
        </Field>
        <Field label="Ata ou transcrição" htmlFor="m-text" hint='Marque itens com "- [ ]", "Ação:" ou "TODO:" e decisões com "Decisão:". Prazos: "até sexta", "até 15/12", "amanhã".'>
          <Textarea id="m-text" name="text" rows={10} required maxLength={60000} defaultValue={prev.text} />
        </Field>
        <Button type="submit" variant="secondary" disabled={previewing}>{previewing ? "Lendo…" : "Ver decisões e tarefas"}</Button>
      </form>
      <div aria-live="polite">
        {prev.error ? <Alert tone="danger">{prev.error}</Alert> : null}
        {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
        {res.done ? <Alert tone="success">{res.done}</Alert> : null}
      </div>

      {p ? (
        <div className="space-y-4">
          <section>
            <h2 className="mb-2 text-sm font-medium">Decisões ({p.decisions.length})</h2>
            {p.decisions.length
              ? <ul className="list-disc space-y-1 pl-5 text-sm">{p.decisions.map((d) => <li key={d.line}>{d.text}</li>)}</ul>
              : <p className="text-sm text-muted">Nenhuma decisão marcada com &quot;Decisão:&quot;.</p>}
          </section>
          <form action={createAction} className="space-y-3">
            <input type="hidden" name="text" value={prev.text ?? ""} />
            <input type="hidden" name="title" value={prev.title ?? ""} />
            <h2 className="text-sm font-medium">Itens de ação ({p.actions.length})</h2>
            {p.actions.length ? (
              <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                {p.actions.map((a) => (
                  <li key={a.line} className="flex items-start gap-3 p-3">
                    <input type="checkbox" name="line" value={a.line} defaultChecked id={`act-${a.line}`} className="mt-1 accent-[var(--gold)]" />
                    <label htmlFor={`act-${a.line}`} className="min-w-0 flex-1">
                      <span className="block">{a.title}</span>
                      <span className="mt-1 flex flex-wrap gap-2 text-xs text-subtle">
                        {a.dueDate ? <Badge tone="warning">prazo {fmt(a.dueDate)}</Badge> : <Badge>sem prazo</Badge>}
                        {a.owner ? <Badge>citado: {a.owner}</Badge> : null}
                        <span>linha {a.line}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nenhum item de ação explícito encontrado. Nada será criado sem marcação.</p>}
            {p.ignored.length ? <p className="text-xs text-warning">Ignorado para revisão: {p.ignored.map((i) => `linha ${i.line} (${i.reason})`).join(", ")}.</p> : null}
            {p.actions.length ? (
              <>
                <p className="text-xs text-subtle">As tarefas ficam privadas para você; o responsável citado vai nas notas. Reenviar a mesma ata não duplica.</p>
                <Button type="submit" disabled={creating}>{creating ? "Criando…" : "Criar tarefas selecionadas"}</Button>
              </>
            ) : null}
          </form>
        </div>
      ) : null}
    </div>
  );
}
