import type { Metadata } from "next";
import { Suspense } from "react";
import { Playground } from "@/components/admin/playground";
import { PromptForm } from "@/components/admin/prompt-form";
import { EmptyHint, Section, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { agentPromptHistory } from "@/server/admin/control";
import { hasAdminPermission } from "@/server/admin/permissions";
import { SAFETY_RULES } from "@/server/admin/playground";
import { auditAdminView } from "@/server/admin/queries";
import { AGENTS } from "@/server/ai/agents";
import { requireAdminPermission } from "@/server/session";
import { activateVersionAction } from "../../configuracoes/actions";

export const metadata: Metadata = { title: "Prompts e playground" };

async function Prompts() {
  const s = await requireAdminPermission("ai.read");
  await auditAdminView(s.userId, "ia:prompts");
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "ai.manage");
  const history = await agentPromptHistory(db);
  const label = (k: string) => { const a = AGENTS.find((x) => x.key === k); return a ? `${a.name} · ${a.title}` : k; };
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Section tour="prompt-editor" title="Editar orientação do agente" description="Publicar cria uma nova versão ativa. A versão usada fica registrada em cada resposta.">
          {canManage ? <PromptForm agents={AGENTS.filter((a) => a.key !== "orchestrator").map((a) => ({ key: a.key, label: label(a.key) }))} /> : <p className="text-sm text-subtle">Seu perfil só consulta.</p>}
          <details className="mt-4 text-xs text-muted"><summary className="cursor-pointer">Regras obrigatórias (não editáveis)</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-2 p-3">{SAFETY_RULES}</pre><p className="mt-2">Isolamento entre contas, níveis de risco e aprovação de ações críticas são aplicados pelo servidor e não podem ser desligados por orientação.</p></details>
        </Section>
        <Section title="Playground" description="Teste antes de publicar.">
          {canManage ? <Playground /> : <p className="text-sm text-subtle">Seu perfil só consulta.</p>}
        </Section>
      </div>
      <Section tour="prompt-history" title="Histórico de versões" description="Reativar = voltar para uma versão anterior (fica na auditoria).">
        {history.length ? (
          <ul className="divide-y divide-border text-sm">
            {history.map((h) => (
              <li key={`${h.agent}-${h.version}`} className="grid gap-2 py-3 sm:grid-cols-[180px_1fr_auto] sm:items-start">
                <span className="font-medium">{label(h.agent)} <span className="text-subtle">v{h.version}</span></span>
                <span className="line-clamp-3 text-xs text-muted">{h.instructions}</span>
                <span className="flex items-center gap-2">
                  <StateBadge state={h.active ? "ok" : "unknown"} label={h.active ? "Ativa" : "Histórico"} />
                  {!h.active && canManage ? (
                    <form action={activateVersionAction}>
                      <input type="hidden" name="agent" value={h.agent} /><input type="hidden" name="version" value={h.version} />
                      <button type="submit" className="h-8 rounded-lg border border-border px-3 text-xs">Restaurar</button>
                    </form>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : <EmptyHint title="Nenhuma orientação publicada">Os agentes usam apenas as regras padrão.</EmptyHint>}
      </Section>
    </div>
  );
}

export default function PromptsPage() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Prompts /></Suspense>;
}
