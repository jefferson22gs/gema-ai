import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Workflow } from "lucide-react";
import { RuleControls } from "@/components/app/rule-controls";
import { RuleEditor } from "@/components/app/rule-editor";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { ACTION_LABELS, TRIGGER_LABELS } from "@/server/automations/dsl";
import { listFlowRuns, listFlows, listFlowVersions } from "@/server/automations/rules-v2";
import { isEntitled } from "@/server/billing/plans";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Regras de automação" };

const RUN_TONE: Record<string, "success" | "neutral" | "danger"> = { succeeded: "success", skipped: "neutral", running: "neutral", failed: "danger" };
const RUN_LABEL: Record<string, string> = { succeeded: "executada", skipped: "ignorada", running: "em execução", failed: "falhou" };

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  const data = await db.asUser(s.userId, async (q) => {
    const flows = await listFlows({ q, ctx });
    const versions = new Map<string, Awaited<ReturnType<typeof listFlowVersions>>>();
    for (const f of flows) versions.set(f.id, await listFlowVersions({ q, ctx }, f.id));
    return {
      flows,
      versions,
      runs: await listFlowRuns({ q, ctx }, undefined, 30),
      entitled: await isEntitled(q, ctx.workspaceId, "automations"),
      canWrite: (await q.query<{ ok: boolean }>("select app.can($1, 'automations', 'write') as ok", [ctx.workspaceId]))[0]?.ok ?? false,
    };
  });
  const { flows, versions, runs, entitled, canWrite } = data;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
      <div className="space-y-6">
        {!entitled ? <Alert tone="warning" title="Automações fora do plano">O plano atual deste workspace não inclui automações. <Link href="/app/assinatura" className="underline">Ver assinatura</Link>.</Alert> : null}
        {!canWrite ? <Alert tone="warning" title="Sem permissão">Seu papel neste workspace não permite criar ou editar automações.</Alert> : null}
        <Card>
          <CardHeader title="Minhas regras" description="Cada edição cria uma nova versão; o histórico mostra qual versão rodou em cada evento." />
          <CardBody>
            {flows.length ? (
              <ul className="divide-y divide-border">
                {flows.map((f) => (
                  <li key={f.id} className="space-y-3 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium">{f.name}</p>
                        <p className="text-xs text-muted">
                          {TRIGGER_LABELS[f.trigger_type]} · {f.definition.actions.map((a) => ACTION_LABELS[a.type]).join(", ")}
                          {f.definition.conditions ? ` · ${f.definition.conditions.items.length} condição(ões) (${f.definition.conditions.op === "and" ? "E" : "OU"})` : ""}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <Badge tone={f.enabled ? "success" : "neutral"}>{f.enabled ? "Ativa" : "Pausada"}</Badge>
                          <Badge>v{f.current_version}</Badge>
                          <span className="text-[11px] text-subtle">limite {f.definition.limits.maxPerHour}/h · {f.definition.limits.maxPerDay}/dia</span>
                          {f.enabled && f.next_run_at ? <span className="text-[11px] text-subtle">· próxima: {formatDateTime(f.next_run_at, ctx.timezone)}</span> : null}
                        </div>
                      </div>
                    </div>
                    <RuleControls id={f.id} enabled={f.enabled} name={f.name} />
                    <details className="rounded-lg border border-border p-3">
                      <summary className="cursor-pointer text-xs font-medium text-muted">Editar (cria a versão {f.current_version + 1})</summary>
                      <div className="mt-3"><RuleEditor id={f.id} initial={f.definition} /></div>
                    </details>
                    <details className="rounded-lg border border-border p-3">
                      <summary className="cursor-pointer text-xs font-medium text-muted">Versões ({versions.get(f.id)?.length ?? 0})</summary>
                      <ol className="mt-2 space-y-2 text-xs">
                        {(versions.get(f.id) ?? []).map((v) => (
                          <li key={v.version}>
                            <p className="font-medium">v{v.version} · {formatDateTime(v.created_at, ctx.timezone)}</p>
                            <pre className="mt-1 max-h-40 overflow-auto rounded bg-surface-2 p-2 text-[11px]">{JSON.stringify(v.definition, null, 2)}</pre>
                          </li>
                        ))}
                      </ol>
                    </details>
                  </li>
                ))}
              </ul>
            ) : <EmptyState icon={<Workflow />} title="Nenhuma regra" description="Monte uma regra ao lado e use Simular para ver o que ela faria antes de salvar." />}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Histórico de execuções" description="Uma execução por regra e evento (idempotente)." />
          <CardBody>
            {runs.length ? (
              <ul className="space-y-2 text-xs">
                {runs.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-all">{r.name} · v{r.version} · <code className="text-subtle">{r.event_key}</code>{r.depth ? ` · profundidade ${r.depth}` : ""}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-subtle">{formatDateTime(r.ran_at, ctx.timezone)}</span>
                      <Badge tone={RUN_TONE[r.status] ?? "neutral"}>{RUN_LABEL[r.status] ?? r.status}</Badge>
                    </span>
                    {r.error ? <p className="w-full text-danger">{r.error}</p> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Sem execuções ainda.</p>}
          </CardBody>
        </Card>
      </div>
      <Card className="h-fit">
        <CardHeader title="Nova regra" description="Quando → se → então. Ações permitidas: notificar, criar tarefa, criar lembrete." />
        <CardBody>{entitled && canWrite ? <RuleEditor /> : <p className="text-sm text-muted">Indisponível neste workspace.</p>}</CardBody>
      </Card>
    </div>
  );
}

export default function RegrasPage() {
  return (
    <>
      <PageHeader
        title="Regras de automação"
        description="Construtor genérico com simulação sem efeitos, versionamento e limites anti-loop."
        actions={<Link href="/app/automacoes" className="text-sm text-muted hover:text-fg">← Modelos e lembretes</Link>}
      />
      <Suspense fallback={<Skeleton className="h-96" />}><Content /></Suspense>
    </>
  );
}
