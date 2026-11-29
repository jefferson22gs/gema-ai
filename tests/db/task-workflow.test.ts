import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Database } from "@/lib/db/types";
import type { ActorContext } from "@/server/context";
import { createTask, completeTask, reopenTask, listTasks, setTaskStage, addChecklistItem, toggleChecklistItem, setTaskDependency, addTaskComment, listTaskComments } from "@/server/services/tasks";
import { createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

let pg: PGlite, db: Database;
let a: Awaited<ReturnType<typeof createUser>>, b: typeof a;
const context = (): ActorContext => ({ userId: a.id, workspaceId: a.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date("2026-11-27T14:00:00Z"), channel: "dashboard" });
const run = <T>(fn: (d: { q: Parameters<Parameters<Database["asUser"]>[1]>[0]; ctx: ActorContext }) => Promise<T>) => db.asUser(a.id, (q) => fn({ q, ctx: context() }));
beforeAll(async () => { pg = await createTestDb(); db = pgliteDatabase(pg); a = await createUser(pg, "a@tasks.test"); b = await createUser(pg, "b@tasks.test"); });
afterAll(async () => { await pg.close(); });

describe("TSK-01 — fluxo de tarefas", () => {
  it("Kanban e conclusão legada mantêm os estados sincronizados", async () => {
    const { task } = await run((d) => createTask(d, { title: "Proposta" }));
    await run((d) => setTaskStage(d, task.id, "doing"));
    expect((await run((d) => listTasks(d))).find((t) => t.id === task.id)?.stage).toBe("doing");
    await run((d) => completeTask(d, task.id));
    expect((await run((d) => listTasks(d, { status: "done" }))).find((t) => t.id === task.id)?.stage).toBe("done");
    await run((d) => reopenTask(d, task.id));
    expect((await run((d) => listTasks(d))).find((t) => t.id === task.id)?.stage).toBe("todo");
  });

  it("checklist impede conclusão incompleta e permite atualização item a item", async () => {
    const { task } = await run((d) => createTask(d, { title: "Revisão" }));
    await run((d) => addChecklistItem(d, task.id, "Conferir valores"));
    await run((d) => addChecklistItem(d, task.id, "Enviar"));
    await expect(run((d) => completeTask(d, task.id))).rejects.toThrow(/checklist/i);
    await run((d) => toggleChecklistItem(d, task.id, 0, true));
    await run((d) => toggleChecklistItem(d, task.id, 1, true));
    await run((d) => setTaskStage(d, task.id, "done"));
    await expect(run((d) => toggleChecklistItem(d, task.id, 0, false))).rejects.toThrow(/reabra/i);
    await expect(run((d) => toggleChecklistItem(d, task.id, 99, true))).rejects.toThrow(/item/i);
  });

  it("dependência bloqueia conclusão, rejeita ciclos e permite remoção", async () => {
    const { task: first } = await run((d) => createTask(d, { title: "Contrato" }));
    const { task: second } = await run((d) => createTask(d, { title: "Pagamento" }));
    await run((d) => setTaskDependency(d, second.id, first.id));
    await expect(run((d) => completeTask(d, second.id))).rejects.toThrow(/dependência/i);
    await expect(run((d) => setTaskDependency(d, first.id, second.id))).rejects.toThrow(/ciclo/i);
    await expect(run((d) => setTaskDependency(d, first.id, first.id))).rejects.toThrow(/ciclo/i);
    await run((d) => completeTask(d, first.id));
    await run((d) => completeTask(d, second.id));
    await run((d) => reopenTask(d, second.id));
    await run((d) => setTaskDependency(d, second.id, null));
  });

  it("comentários e alterações isolados por tarefa, workspace e autor", async () => {
    const { task } = await run((d) => createTask(d, { title: "Privada" }));
    await run((d) => addTaskComment(d, task.id, "Texto <script> não executável"));
    expect(await run((d) => listTaskComments(d, task.id))).toHaveLength(1);
    const other = (q: Parameters<Parameters<Database["asUser"]>[1]>[0]) => ({ q, ctx: { ...context(), userId: b.id, workspaceId: b.personalWorkspaceId } });
    expect(await db.asUser(b.id, (q) => listTaskComments(other(q), task.id))).toEqual([]);
    await expect(db.asUser(b.id, (q) => addTaskComment(other(q), task.id, "Intrusão"))).rejects.toThrow();
    await expect(db.asUser(b.id, (q) => setTaskStage(other(q), task.id, "done"))).rejects.toThrow();
    const { task: otherTask } = await db.asUser(b.id, (q) => createTask(other(q), { title: "Outra" }));
    await expect(run((d) => setTaskDependency(d, task.id, otherTask.id))).rejects.toThrow();
    await expect(db.asUser(b.id, (q) => q.query("insert into task_comments (workspace_id, task_id, author_id, body) values ($1,$2,$3,'forjado')", [a.personalWorkspaceId, task.id, a.id]))).rejects.toThrow();
  });

  it("Hoje, próximos 7 dias e atrasadas usam o fuso e excluem concluídas", async () => {
    for (const [title, due] of [["Ontem", "2026-11-27T02:59:00Z"], ["Hoje", "2026-11-27T03:00:00Z"], ["Amanhã", "2026-11-28T14:00:00Z"], ["Depois", "2026-12-04T03:00:00Z"]]) {
      await run((d) => createTask(d, { title, dueAt: new Date(due) }));
    }
    expect((await run((d) => listTasks(d, { view: "today" }))).map((t) => t.title)).toEqual(["Hoje"]);
    expect((await run((d) => listTasks(d, { view: "week" }))).map((t) => t.title)).toEqual(["Hoje", "Amanhã"]);
    expect((await run((d) => listTasks(d, { view: "overdue" }))).map((t) => t.title)).toEqual(["Ontem", "Hoje"]);
  });
});
