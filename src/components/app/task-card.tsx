"use client";

import { useActionState, useCallback, useState, useTransition } from "react";
import { Circle, CircleCheck, Link2, ListChecks, MessageSquare, Trash2 } from "lucide-react";
import type { ActionState } from "@/app/app/actions";
import { deleteTaskAction } from "@/app/app/actions";
import {
  addChecklistItemAction, addCommentAction, loadCommentsAction, setDependencyAction, setStageAction, toggleChecklistItemAction, toggleDoneAction,
} from "@/app/app/tarefas/actions";
import { Alert, Badge, Button, Input, Select, Textarea } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export interface TaskCardData {
  id: string;
  title: string;
  notes: string | null;
  priority: "low" | "medium" | "high" | "urgent";
  stage: "todo" | "doing" | "done";
  dueLabel: string | null;
  overdue: boolean;
  projectName: string | null;
  sourceLabel: string | null;
  checklist: { text: string; done: boolean }[];
  dependsOn: string | null;
  canEdit: boolean;
}

const PRIORITY = { urgent: ["Urgente", "danger"], high: ["Alta", "warning"], medium: ["Média", "neutral"], low: ["Baixa", "neutral"] } as const;
export const STAGE_LABEL = { todo: "A fazer", doing: "Em andamento", done: "Concluída" } as const;

function Feedback({ state }: { state: ActionState }) {
  return <div aria-live="polite">{state.error ? <Alert tone="danger">{state.error}</Alert> : null}</div>;
}

function Comments({ taskId, canEdit }: { taskId: string; canEdit: boolean }) {
  const [items, setItems] = useState<{ id: string; body: string; createdAt: string; author: string }[] | null>(null);
  const [loading, startLoading] = useTransition();
  const load = useCallback(() => startLoading(async () => setItems(await loadCommentsAction(taskId))), [taskId]);
  // Publicar devolve o estado e já recarrega a lista (a primeira carga acontece ao abrir a seção).
  const [state, action, pending] = useActionState(async (prev: ActionState, form: FormData) => {
    const r = await addCommentAction(prev, form);
    if (r.ok) setItems(await loadCommentsAction(taskId));
    return r;
  }, {});
  return (
    <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && items === null) load(); }}>
      <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-muted hover:text-fg"><MessageSquare className="size-3.5" />Comentários</summary>
      <div className="mt-2 space-y-2">
        {loading && items === null ? <p className="text-xs text-subtle">Carregando…</p> : null}
        {items?.length === 0 ? <p className="text-xs text-subtle">Sem comentários.</p> : null}
        <ul className="space-y-2">
          {items?.map((c) => (
            <li key={c.id} className="rounded-md bg-surface-2 px-3 py-2 text-xs">
              <p className="text-subtle">{c.author} · {new Date(c.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>
              <p className="mt-0.5 whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form action={action} className="space-y-2">
            <input type="hidden" name="id" value={taskId} />
            <label className="sr-only" htmlFor={`cm-${taskId}`}>Novo comentário</label>
            <Textarea id={`cm-${taskId}`} name="body" rows={2} maxLength={2000} required placeholder="Escreva um comentário" />
            <Feedback state={state} />
            <Button size="sm" variant="secondary" disabled={pending}>{pending ? "Publicando…" : "Comentar"}</Button>
          </form>
        ) : null}
      </div>
    </details>
  );
}

export function TaskCard({ task, dependencyOptions, compact = false }: { task: TaskCardData; dependencyOptions: { id: string; title: string }[]; compact?: boolean }) {
  const [doneState, doneAction, donePending] = useActionState(toggleDoneAction, {});
  const [stageState, stageAction] = useActionState(setStageAction, {});
  const [itemState, itemAction] = useActionState(toggleChecklistItemAction, {});
  const [newItemState, newItemAction, newItemPending] = useActionState(addChecklistItemAction, {});
  const [depState, depAction] = useActionState(setDependencyAction, {});
  const done = task.stage === "done";
  const checked = task.checklist.filter((i) => i.done).length;
  const blockedBy = task.dependsOn ? dependencyOptions.find((o) => o.id === task.dependsOn) : null;

  return (
    <article className={cn("rounded-lg border border-border bg-surface p-3", done && "opacity-80")} aria-label={task.title}>
      <div className="flex items-start gap-2">
        <form action={doneAction}>
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="done" value={String(done)} />
          <button disabled={!task.canEdit || donePending} aria-label={done ? `Reabrir ${task.title}` : `Concluir ${task.title}`} className="mt-0.5 text-muted hover:text-gold disabled:opacity-50">
            {done ? <CircleCheck className="size-5 text-success" /> : <Circle className="size-5" />}
          </button>
        </form>
        <div className="min-w-0 flex-1">
          <p className={cn("break-words text-sm", done && "text-subtle line-through")}>{task.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Badge tone={PRIORITY[task.priority][1]}>{PRIORITY[task.priority][0]}</Badge>
            {task.dueLabel ? <span className={task.overdue ? "text-danger" : ""}>{task.overdue ? "Atrasada · " : ""}{task.dueLabel}</span> : null}
            {task.projectName ? <Badge tone="gold">{task.projectName}</Badge> : null}
            {task.sourceLabel ? <Badge>{task.sourceLabel}</Badge> : null}
            {task.checklist.length ? <span className="flex items-center gap-1"><ListChecks className="size-3.5" />{checked}/{task.checklist.length}</span> : null}
            {blockedBy ? <span className="flex items-center gap-1 text-warning"><Link2 className="size-3.5" />depende de “{blockedBy.title}”</span> : null}
          </div>
        </div>
        {task.canEdit ? (
          <form action={deleteTaskAction}>
            <input type="hidden" name="id" value={task.id} />
            <button className="text-subtle hover:text-danger" aria-label={`Excluir ${task.title}`}><Trash2 className="size-4" /></button>
          </form>
        ) : null}
      </div>
      <Feedback state={doneState} />

      {task.canEdit ? (
        <form action={stageAction} className="mt-2 flex items-center gap-2">
          <input type="hidden" name="id" value={task.id} />
          <label className="sr-only" htmlFor={`st-${task.id}`}>Etapa de {task.title}</label>
          <Select id={`st-${task.id}`} name="stage" defaultValue={task.stage} key={task.stage} className="h-8 text-xs"
            onChange={(e) => e.currentTarget.form?.requestSubmit()}>
            {Object.entries(STAGE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <noscript><Button size="sm" variant="secondary">Mover</Button></noscript>
        </form>
      ) : null}
      <Feedback state={stageState} />

      <details className="mt-2" open={!compact && task.checklist.length > 0 && !done}>
        <summary className="cursor-pointer text-xs text-muted hover:text-fg">Detalhes</summary>
        <div className="mt-2 space-y-3">
          {task.notes ? <p className="whitespace-pre-wrap break-words text-xs text-muted">{task.notes}</p> : null}
          <div>
            <p className="mb-1 text-xs font-medium">Checklist</p>
            <ul className="space-y-1">
              {task.checklist.map((item, i) => (
                <li key={`${i}-${item.text}`}>
                  <form action={itemAction}>
                    <input type="hidden" name="id" value={task.id} />
                    <input type="hidden" name="index" value={i} />
                    <input type="hidden" name="done" value={String(!item.done)} />
                    <button disabled={!task.canEdit} className="flex items-start gap-2 text-left text-xs disabled:cursor-default" aria-pressed={item.done}>
                      {item.done ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-success" /> : <Circle className="mt-0.5 size-3.5 shrink-0 text-subtle" />}
                      <span className={item.done ? "text-subtle line-through" : ""}>{item.text}</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <Feedback state={itemState} />
            {task.canEdit ? (
              <form action={newItemAction} className="mt-2 flex gap-2">
                <input type="hidden" name="id" value={task.id} />
                <label className="sr-only" htmlFor={`ck-${task.id}`}>Novo item do checklist</label>
                <Input id={`ck-${task.id}`} name="text" maxLength={300} required placeholder="Novo item" className="h-8 text-xs" key={task.checklist.length} />
                <Button size="sm" variant="secondary" disabled={newItemPending}>Adicionar</Button>
              </form>
            ) : null}
            <Feedback state={newItemState} />
          </div>
          {task.canEdit ? (
            <form action={depAction} className="space-y-1">
              <input type="hidden" name="id" value={task.id} />
              <label className="text-xs font-medium" htmlFor={`dp-${task.id}`}>Depende de</label>
              <Select id={`dp-${task.id}`} name="dependsOn" defaultValue={task.dependsOn ?? ""} key={task.dependsOn ?? "none"} className="h-8 text-xs"
                onChange={(e) => e.currentTarget.form?.requestSubmit()}>
                <option value="">Nenhuma</option>
                {dependencyOptions.filter((o) => o.id !== task.id).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
              </Select>
              <Feedback state={depState} />
            </form>
          ) : null}
          <Comments taskId={task.id} canEdit={task.canEdit} />
        </div>
      </details>
    </article>
  );
}
