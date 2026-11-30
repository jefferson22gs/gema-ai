import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CheckSquare, Columns3, List } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { STAGE_LABEL, TaskCard, type TaskCardData } from "@/components/app/task-card";
import { Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { listProjects, listTasks, type TaskRow } from "@/server/services/tasks";
import { actorContext, requireSession } from "@/server/session";
import { createTaskAction } from "../actions";

export const metadata: Metadata = { title: "Tarefas" };

const VIEWS = [["", "Todas"], ["today", "Hoje"], ["week", "Próximos 7 dias"], ["overdue", "Atrasadas"]] as const;
const SOURCE: Record<string, string> = { whatsapp: "WhatsApp", ai: "IA", automation: "Automação" };

async function TaskBoard({ searchParams }: { searchParams: PageProps<"/app/tarefas">["searchParams"] }) {
  const sp = await searchParams;
  const s = await requireSession();
  const ctx = actorContext(s);
  const mode = sp.modo === "kanban" ? "kanban" : "lista";
  const view = sp.visao === "today" || sp.visao === "week" || sp.visao === "overdue" ? sp.visao : undefined;
  // No Kanban as concluídas aparecem na coluna própria; na lista, o filtro de status vale.
  const status = mode === "kanban" ? "all" : sp.status === "done" || sp.status === "all" ? sp.status : "open";
  const search = typeof sp.q === "string" ? sp.q.slice(0, 100) : undefined;
  const { tasks, projects, openForDeps } = await db.asUser(s.userId, async (q) => ({
    tasks: await listTasks({ q, ctx }, { status: view ? "open" : status, search, view }),
    projects: await listProjects({ q, ctx }),
    openForDeps: await listTasks({ q, ctx }, { status: "all", limit: 300 }),
  }));
  const depOptions = openForDeps.map((t) => ({ id: t.id, title: t.title }));
  const toCard = (t: TaskRow): TaskCardData => ({
    id: t.id,
    title: t.title,
    notes: t.notes,
    priority: t.priority,
    stage: t.stage,
    dueLabel: t.due_at ? formatDateTime(t.due_at, ctx.timezone) : null,
    overdue: !t.completed_at && !!t.due_at && new Date(t.due_at) < ctx.now,
    projectName: t.project_name,
    sourceLabel: SOURCE[t.source] ?? null,
    checklist: t.checklist ?? [],
    dependsOn: t.depends_on,
    canEdit: t.owner_id === s.userId || t.visibility === "workspace",
  });
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const next = { modo: mode, visao: view, status: mode === "lista" ? status : undefined, q: search, ...patch };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    return `?${p.toString()}`;
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Modo de exibição" className="flex rounded-lg border border-border p-0.5 text-xs">
            <Link href={href({ modo: "lista" })} aria-current={mode === "lista" ? "page" : undefined} className={cn("flex items-center gap-1 rounded-md px-3 py-1.5", mode === "lista" ? "bg-surface-2 text-fg" : "text-muted")}><List className="size-3.5" />Lista</Link>
            <Link href={href({ modo: "kanban" })} aria-current={mode === "kanban" ? "page" : undefined} className={cn("flex items-center gap-1 rounded-md px-3 py-1.5", mode === "kanban" ? "bg-surface-2 text-fg" : "text-muted")}><Columns3 className="size-3.5" />Kanban</Link>
          </nav>
          <nav aria-label="Período" className="flex flex-wrap rounded-lg border border-border p-0.5 text-xs">
            {VIEWS.map(([v, l]) => (
              <Link key={v || "all"} href={href({ visao: v || undefined })} aria-current={(view ?? "") === v ? "page" : undefined}
                className={cn("rounded-md px-3 py-1.5", (view ?? "") === v ? "bg-surface-2 text-fg" : "text-muted")}>{l}</Link>
            ))}
          </nav>
          {mode === "lista" && !view ? (
            <nav aria-label="Situação" className="flex rounded-lg border border-border p-0.5 text-xs">
              {[["open", "Abertas"], ["done", "Concluídas"], ["all", "Todas"]].map(([v, l]) => (
                <Link key={v} href={href({ status: v })} aria-current={v === status ? "page" : undefined} className={cn("rounded-md px-3 py-1.5", v === status ? "bg-surface-2 text-fg" : "text-muted")}>{l}</Link>
              ))}
            </nav>
          ) : null}
          <form role="search" className="ml-auto flex gap-2">
            <input type="hidden" name="modo" value={mode} />
            {view ? <input type="hidden" name="visao" value={view} /> : null}
            <label htmlFor="tq" className="sr-only">Buscar tarefas</label>
            <Input id="tq" name="q" defaultValue={search} placeholder="Buscar" className="h-8 w-44" />
          </form>
        </div>

        {mode === "kanban" ? (
          <div className="grid gap-4 md:grid-cols-3">
            {(Object.keys(STAGE_LABEL) as (keyof typeof STAGE_LABEL)[]).map((stage) => {
              const col = tasks.filter((t) => t.stage === stage);
              return (
                <section key={stage} aria-labelledby={`col-${stage}`} className="rounded-xl border border-border bg-bg-elevated p-3">
                  <h2 id={`col-${stage}`} className="mb-3 flex items-center justify-between text-sm font-medium">
                    {STAGE_LABEL[stage]}<span className="text-xs text-subtle">{col.length}</span>
                  </h2>
                  <div className="space-y-2">
                    {col.length ? col.map((t) => <TaskCard key={t.id} task={toCard(t)} dependencyOptions={depOptions} compact />) : <p className="py-4 text-center text-xs text-subtle">Nada aqui.</p>}
                  </div>
                </section>
              );
            })}
          </div>
        ) : tasks.length ? (
          <div className="space-y-2">{tasks.map((t) => <TaskCard key={t.id} task={toCard(t)} dependencyOptions={depOptions} />)}</div>
        ) : (
          <Card>
            <CardBody>
              <EmptyState icon={<CheckSquare />}
                title={view === "overdue" ? "Nenhuma tarefa atrasada" : view ? "Nada para este período" : status === "done" ? "Nenhuma tarefa concluída" : "Nenhuma tarefa aberta"}
                description="Crie ao lado ou diga ao assistente: “criar tarefa enviar proposta até sexta”." />
            </CardBody>
          </Card>
        )}
        <p className="text-xs text-subtle">Uma tarefa só é concluída com o checklist completo e a dependência concluída.</p>
      </div>

      <Card className="h-fit">
        <CardHeader title="Nova tarefa" />
        <CardBody>
          <ActionForm action={createTaskAction} submitLabel="Criar tarefa">
            <Field label="Título" htmlFor="title"><Input id="title" name="title" required maxLength={200} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Prazo" htmlFor="dueDate"><Input id="dueDate" name="dueDate" type="date" /></Field>
              <Field label="Hora" htmlFor="dueTime"><Input id="dueTime" name="dueTime" type="time" /></Field>
            </div>
            <Field label="Prioridade" htmlFor="priority">
              <Select id="priority" name="priority" defaultValue="medium">
                <option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="urgent">Urgente</option>
              </Select>
            </Field>
            {projects.length ? (
              <Field label="Projeto" htmlFor="projectId">
                <Select id="projectId" name="projectId" defaultValue=""><option value="">Nenhum</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
              </Field>
            ) : null}
            <Field label="Notas" htmlFor="notes"><Textarea id="notes" name="notes" rows={3} maxLength={2000} /></Field>
            {s.workspace.kind !== "personal" ? (
              <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="visibility" value="workspace" className="accent-[var(--gold)]" /> Compartilhar com o workspace</label>
            ) : null}
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}

export default function TarefasPage(props: PageProps<"/app/tarefas">) {
  return (
    <>
      <PageHeader title="Tarefas" description="Lista ou Kanban, com checklist, dependências e comentários."
        actions={<Link href="/app/tarefas/reuniao" className={buttonVariants({ variant: "secondary", size: "sm" })}>Da ata para tarefas</Link>} />
      <Suspense fallback={<Skeleton className="h-96" />}><TaskBoard searchParams={props.searchParams} /></Suspense>
    </>
  );
}
