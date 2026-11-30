// Gera TASK_QUEUE.json a partir de IMPLEMENTATION_STATUS.md (fonte única do backlog).
// Uso: node scripts/build-task-queue.mjs
import { readFileSync, writeFileSync } from "node:fs";

const rows = readFileSync("IMPLEMENTATION_STATUS.md", "utf8").split(/\r?\n/)
  .filter((l) => /^\| [A-Z0-9]+-[A-Z0-9-]+ \|/.test(l))
  .map((l) => l.split("|").map((c) => c.trim()));

const tasks = rows.map((c) => ({
  id: c[1], module: c[2], description: c[3], priority: c[4], dependsOn: c[5] === "—" ? [] : c[5].split(/[,\s]+/).filter((d) => /^[A-Z]/.test(d)),
  acceptance: c[6], status: c[7], evidence: c[8] === "—" ? null : c[8], commit: c[9] === "—" ? null : c[9],
  blocker: c[10] === "—" ? null : c[10],
}));

const done = new Set(tasks.filter((t) => ["Testada", "Homologada"].includes(t.status)).map((t) => t.id));
// Executável agora: não concluída e não "Bloqueada externamente". Tarefa com credencial pendente (BLK-xx) é executável
// até o nível de adaptador + teste de contrato; só a homologação real espera a credencial (registrado em `blocker`).
const fullyBlocked = (t) => t.status === "Bloqueada externamente";
for (const t of tasks) {
  t.executable = !done.has(t.id) && !fullyBlocked(t);
  t.needsCredentialForHomologation = !!t.blocker && /BLK/.test(t.blocker);
}
const summary = {
  generatedAt: new Date().toISOString(),
  total: tasks.length,
  byStatus: Object.fromEntries([...new Set(tasks.map((t) => t.status))].map((s) => [s, tasks.filter((t) => t.status === s).length])),
  executableNow: tasks.filter((t) => t.executable).map((t) => t.id),
  blockedExternally: tasks.filter((t) => !done.has(t.id) && fullyBlocked(t)).map((t) => ({ id: t.id, blocker: t.blocker })),
};
writeFileSync("TASK_QUEUE.json", `${JSON.stringify({ summary, tasks }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
