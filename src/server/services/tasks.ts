import { addDaysToDateString, localDateString, zonedToUtc } from "@/lib/time";
import { DomainError, type ServiceDeps } from "../context";

export interface TaskRow {
  id: string;
  title: string;
  notes: string | null;
  priority: "low" | "medium" | "high" | "urgent";
  tags: string[];
  due_at: Date | null;
  completed_at: Date | null;
  project_id: string | null;
  project_name: string | null;
  assignee_id: string | null;
  visibility: "private" | "workspace";
  source: string;
  checklist: { text: string; done: boolean }[];
  stage: "todo" | "doing" | "done";
  depends_on: string | null;
  owner_id: string;
}

export interface TaskInput {
  title: string;
  notes?: string;
  priority?: TaskRow["priority"];
  dueAt?: Date | null;
  tags?: string[];
  projectId?: string;
  visibility?: "private" | "workspace";
  source?: "manual" | "ai" | "whatsapp" | "automation";
  idempotencyKey?: string;
}

const SELECT = `select t.id, t.title, t.notes, t.priority, t.tags, t.due_at, t.completed_at, t.project_id, p.name as project_name,
  t.assignee_id, t.visibility, t.source, t.checklist, t.stage, t.depends_on, t.owner_id
  from tasks t left join projects p on p.id = t.project_id`;

export async function createTask(deps: ServiceDeps, input: TaskInput): Promise<{ task: TaskRow; created: boolean }> {
  const title = input.title.trim();
  if (!title) throw new DomainError("invalid", "Título obrigatório.");
  const rows = await deps.q.query<{ id: string }>(
    `insert into tasks (workspace_id, owner_id, visibility, title, notes, priority, due_at, tags, project_id, source, idempotency_key)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (workspace_id, idempotency_key) do nothing returning id`,
    [deps.ctx.workspaceId, deps.ctx.userId, input.visibility ?? "private", title, input.notes ?? null, input.priority ?? "medium",
      input.dueAt ?? null, input.tags ?? [], input.projectId ?? null, input.source ?? "manual", input.idempotencyKey ?? null],
  );
  const created = rows.length > 0;
  const id = created
    ? rows[0].id
    : (await deps.q.query<{ id: string }>("select id from tasks where workspace_id = $1 and idempotency_key = $2", [deps.ctx.workspaceId, input.idempotencyKey]))[0]?.id;
  const [task] = await deps.q.query<TaskRow>(`${SELECT} where t.id = $1`, [id]);
  return { task, created };
}

export async function listTasks(
  { q, ctx }: ServiceDeps,
  f: { status?: "open" | "done" | "all"; projectId?: string; search?: string; limit?: number; view?: "today" | "week" | "overdue" } = {},
): Promise<TaskRow[]> {
  const day = localDateString(ctx.now, ctx.timezone);
  const from = f.view === "today" || f.view === "week" ? zonedToUtc(day, "00:00", ctx.timezone) : null;
  const until = f.view === "overdue" ? ctx.now : f.view ? zonedToUtc(addDaysToDateString(day, f.view === "week" ? 7 : 1), "00:00", ctx.timezone) : null;
  return q.query<TaskRow>(
    `${SELECT}
     where t.workspace_id = $1
       and ($2 = 'all' or ($2 = 'open' and t.completed_at is null) or ($2 = 'done' and t.completed_at is not null))
       and ($3::uuid is null or t.project_id = $3)
       and ($4::text is null or t.title ilike '%' || $4 || '%')
       and ($6::timestamptz is null or t.due_at >= $6)
       and ($7::timestamptz is null or (t.due_at < $7 and t.completed_at is null))
     order by t.completed_at nulls first, t.due_at nulls last,
       case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end
     limit $5`,
    [ctx.workspaceId, f.status ?? "open", f.projectId ?? null, f.search ?? null, Math.min(f.limit ?? 200, 500), from, until],
  );
}

/** Erros de regra vindos do trigger do banco (checklist, dependência, ciclo) viram mensagem para o usuário. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw e;
    const msg = e instanceof Error ? e.message : "";
    if (/checklist|depend|ciclo|Ciclo|Item de checklist/i.test(msg)) throw new DomainError("invalid", msg);
    throw e;
  }
}

async function getTask({ q, ctx }: ServiceDeps, id: string): Promise<TaskRow> {
  const [task] = await q.query<TaskRow>(`${SELECT} where t.id = $1 and t.workspace_id = $2`, [id, ctx.workspaceId]);
  if (!task) throw new DomainError("not_found", "Tarefa não encontrada.");
  return task;
}

export const TASK_STAGES = ["todo", "doing", "done"] as const;

export async function setTaskStage(deps: ServiceDeps, id: string, stage: TaskRow["stage"]): Promise<TaskRow> {
  if (!TASK_STAGES.includes(stage)) throw new DomainError("invalid", "Etapa inválida.");
  const rows = await guarded(() => deps.q.query("update tasks set stage = $3 where id = $1 and workspace_id = $2 returning id", [id, deps.ctx.workspaceId, stage]));
  if (!rows.length) throw new DomainError("not_found", "Tarefa não encontrada ou sem permissão.");
  return getTask(deps, id);
}

export async function addChecklistItem(deps: ServiceDeps, id: string, text: string): Promise<TaskRow> {
  const clean = text.trim();
  if (!clean || clean.length > 300) throw new DomainError("invalid", "Item de checklist deve ter de 1 a 300 caracteres.");
  const rows = await guarded(() => deps.q.query(
    `update tasks set checklist = checklist || jsonb_build_array(jsonb_build_object('text', $3::text, 'done', false)),
       stage = case when stage = 'done' then 'doing' else stage end
     where id = $1 and workspace_id = $2 returning id`,
    [id, deps.ctx.workspaceId, clean],
  ));
  if (!rows.length) throw new DomainError("not_found", "Tarefa não encontrada ou sem permissão.");
  return getTask(deps, id);
}

export async function toggleChecklistItem(deps: ServiceDeps, id: string, index: number, done: boolean): Promise<TaskRow> {
  const task = await getTask(deps, id);
  if (!Number.isInteger(index) || index < 0 || index >= task.checklist.length) throw new DomainError("invalid", "Item de checklist inexistente.");
  if (task.completed_at && !done) throw new DomainError("invalid", "Tarefa concluída: reabra antes de desmarcar itens.");
  const rows = await guarded(() => deps.q.query(
    "update tasks set checklist = jsonb_set(checklist, array[$3::text, 'done'], to_jsonb($4::boolean)) where id = $1 and workspace_id = $2 returning id",
    [id, deps.ctx.workspaceId, String(index), done],
  ));
  if (!rows.length) throw new DomainError("not_found", "Tarefa não encontrada ou sem permissão.");
  return getTask(deps, id);
}

export async function setTaskDependency(deps: ServiceDeps, id: string, dependsOn: string | null): Promise<TaskRow> {
  if (dependsOn === id) throw new DomainError("invalid", "Ciclo de dependência não permitido.");
  const rows = await guarded(() => deps.q.query("update tasks set depends_on = $3 where id = $1 and workspace_id = $2 returning id", [id, deps.ctx.workspaceId, dependsOn]));
  if (!rows.length) throw new DomainError("not_found", "Tarefa não encontrada ou sem permissão.");
  return getTask(deps, id);
}

export interface TaskCommentRow {
  id: string;
  body: string;
  created_at: Date;
  author_id: string;
  author_name: string | null;
}

export async function addTaskComment(deps: ServiceDeps, id: string, body: string): Promise<void> {
  const clean = body.trim();
  if (!clean || clean.length > 2000) throw new DomainError("invalid", "Comentário deve ter de 1 a 2000 caracteres.");
  await getTask(deps, id);
  await deps.q.query("insert into task_comments (workspace_id, task_id, author_id, body) values ($1, $2, $3, $4)", [deps.ctx.workspaceId, id, deps.ctx.userId, clean]);
}

export async function listTaskComments({ q, ctx }: ServiceDeps, id: string): Promise<TaskCommentRow[]> {
  return q.query<TaskCommentRow>(
    `select c.id, c.body, c.created_at, c.author_id, p.full_name as author_name from task_comments c
     left join profiles p on p.id = c.author_id where c.task_id = $1 and c.workspace_id = $2 order by c.created_at limit 200`,
    [id, ctx.workspaceId],
  );
}

export async function findTasksByTitle(deps: ServiceDeps, title: string): Promise<TaskRow[]> {
  return listTasks(deps, { status: "open", search: title, limit: 5 });
}

export async function completeTask({ q, ctx }: ServiceDeps, id: string): Promise<TaskRow> {
  const rows = await guarded(() => q.query<{ id: string }>(
    "update tasks set completed_at = now() where id = $1 and workspace_id = $2 and completed_at is null returning id",
    [id, ctx.workspaceId],
  ));
  if (!rows.length) throw new DomainError("not_found", "Tarefa não encontrada ou já concluída.");
  const [task] = await q.query<TaskRow>(`${SELECT} where t.id = $1`, [id]);
  return task;
}

export async function reopenTask({ q, ctx }: ServiceDeps, id: string): Promise<void> {
  await q.query("update tasks set completed_at = null where id = $1 and workspace_id = $2", [id, ctx.workspaceId]);
}

export async function deleteTask({ q, ctx }: ServiceDeps, id: string): Promise<boolean> {
  const rows = await q.query("delete from tasks where id = $1 and workspace_id = $2 returning id", [id, ctx.workspaceId]);
  return rows.length > 0;
}

export interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  due_on: string | null;
  open_tasks: number;
  done_tasks: number;
}

export async function listProjects({ q, ctx }: ServiceDeps): Promise<ProjectRow[]> {
  return q.query<ProjectRow>(
    `select p.id, p.name, p.description, p.status, p.due_on,
       count(t.id) filter (where t.completed_at is null)::bigint as open_tasks,
       count(t.id) filter (where t.completed_at is not null)::bigint as done_tasks
     from projects p left join tasks t on t.project_id = p.id
     where p.workspace_id = $1 and p.status <> 'archived'
     group by p.id order by p.created_at desc`,
    [ctx.workspaceId],
  );
}

export async function createProject(deps: ServiceDeps, input: { name: string; description?: string; dueOn?: string; visibility?: "private" | "workspace" }) {
  const name = input.name.trim();
  if (!name) throw new DomainError("invalid", "Nome obrigatório.");
  const [row] = await deps.q.query<{ id: string }>(
    "insert into projects (workspace_id, owner_id, visibility, name, description, due_on) values ($1, $2, $3, $4, $5, $6) returning id",
    [deps.ctx.workspaceId, deps.ctx.userId, input.visibility ?? "workspace", name, input.description ?? null, input.dueOn ?? null],
  );
  return row.id;
}
