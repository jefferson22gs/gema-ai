import { PromptForm } from "@/components/admin/prompt-form";
import { AdminTable } from "@/components/admin/table";
import { Badge, Button, Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { agentPromptHistory } from "@/server/admin/control";
import { auditAdminView, featureFlags, supportCases } from "@/server/admin/queries";
import { AGENTS } from "@/server/ai/agents";
import { requireAdminPermission } from "@/server/session";
import { activateVersionAction, toggleFlagAction } from "./actions";

/**
 * Flags cadastradas que ainda não controlam nada no código (não há adaptador para desligar). Mostradas como
 * "sem efeito" para o administrador não achar que desligou algo. Ao ligar o controle no código, remover daqui.
 */
const FLAGS_WITHOUT_EFFECT = new Set(["integration.google", "integration.agendafacil365", "integration.belvo"]);

export default async function Configuracoes() {
  const s = await requireAdminPermission("settings.manage");
  await auditAdminView(s.userId, "configuracoes");
  const [flags, cases, history] = await Promise.all([featureFlags(), supportCases(), agentPromptHistory(db)]);
  const agentLabel = (k: string) => AGENTS.find((a) => a.key === k)?.title ?? k;
  return (
    <div className="space-y-6">
      <Card data-tour="settings-flags">
        <CardHeader title="Feature flags" description="Alteração vale em até 30 segundos em todas as instâncias e fica na auditoria." />
        <CardBody>
          <AdminTable
            headers={["Chave", "Descrição", "Estado", ""]}
            rows={flags.map((f) => [
              <code key="k" className="text-xs">{f.key}</code>, f.description,
              FLAGS_WITHOUT_EFFECT.has(f.key)
                ? <Badge key="st" tone="neutral">sem efeito (sem adaptador)</Badge>
                : <Badge key="st" tone={f.enabled ? "success" : "neutral"}>{f.enabled ? "ligada" : "desligada"}</Badge>,
              FLAGS_WITHOUT_EFFECT.has(f.key) ? <span key="f" className="text-xs text-subtle">—</span> : (
                <form key="f" action={toggleFlagAction}>
                  <input type="hidden" name="key" value={f.key} />
                  <input type="hidden" name="enabled" value={String(!f.enabled)} />
                  <Button size="sm" variant="secondary">{f.enabled ? "Desligar" : "Ligar"}</Button>
                </form>
              ),
            ])}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Orientação dos agentes (versionada)" description="Cada publicação cria uma versão; só uma fica ativa por agente. A versão usada fica registrada em cada resposta." />
        <CardBody className="space-y-6">
          <PromptForm agents={AGENTS.filter((a) => a.key !== "orchestrator").map((a) => ({ key: a.key, label: `${a.name} · ${a.title}` }))} />
          <AdminTable
            headers={["Agente", "Versão", "Orientação", "Estado", ""]}
            rows={history.map((h) => [
              agentLabel(h.agent), `v${h.version}`, <span key="t" className="line-clamp-2 text-xs">{h.instructions}</span>,
              <Badge key="st" tone={h.active ? "success" : "neutral"}>{h.active ? "ativa" : "histórico"}</Badge>,
              h.active ? null : (
                <form key="r" action={activateVersionAction}>
                  <input type="hidden" name="agent" value={h.agent} />
                  <input type="hidden" name="version" value={h.version} />
                  <Button size="sm" variant="secondary">Reativar</Button>
                </form>
              ),
            ])}
            empty="Nenhuma orientação publicada: os agentes usam apenas as regras padrão."
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Chamados de suporte" />
        <CardBody>
          <AdminTable
            headers={["Aberto em", "Assunto", "Status", "Acesso a dados autorizado até"]}
            rows={cases.map((c) => [
              new Date(c.created_at).toLocaleString("pt-BR"), c.subject, c.status,
              c.data_access_granted_until ? new Date(c.data_access_granted_until).toLocaleString("pt-BR") : "Não autorizado",
            ])}
            empty="Nenhum chamado."
          />
          <p className="mt-3 text-xs text-subtle">Acesso a dados de cliente só com autorização registrada no chamado.</p>
        </CardBody>
      </Card>
    </div>
  );
}
