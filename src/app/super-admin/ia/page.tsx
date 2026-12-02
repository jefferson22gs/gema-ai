import { RouteForm } from "@/components/admin/route-form";
import { AdminTable } from "@/components/admin/table";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { aiCostByAgent, aiModelRoutes, auditAdminView } from "@/server/admin/queries";
import { AGENTS } from "@/server/ai/agents";
import { requireAdminPermission } from "@/server/session";

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;

export default async function IaAdmin() {
  const s = await requireAdminPermission("ai.read");
  await auditAdminView(s.userId, "ia");
  const [costs, routes] = await Promise.all([aiCostByAgent(), aiModelRoutes()]);
  const total = costs.reduce((t, c) => t + c.cost_usd, 0);
  return (
    <div className="space-y-6">
      <Card data-tour="ai-usage">
        <CardHeader title="Custo de IA por agente (30 dias)" description={`Total estimado: ${usd(total)}. Calculado com o preço da rota de cada chamada (ou o padrão do ambiente).`} />
        <CardBody>
          <AdminTable
            headers={["Agente", "Modelo", "Chamadas", "Falhas", "Tokens entrada", "Tokens saída", "Custo", "Latência média"]}
            rows={costs.map((c) => [c.agent, c.model, c.calls, c.failures, Number(c.input_tokens).toLocaleString("pt-BR"), Number(c.output_tokens).toLocaleString("pt-BR"), usd(c.cost_usd), c.avg_latency_ms ? `${c.avg_latency_ms} ms` : "—"])}
            empty="Nenhuma chamada de IA registrada nos últimos 30 dias."
          />
        </CardBody>
      </Card>
      <Card data-tour="ai-routes">
        <CardHeader title="Roteamento de modelo" description="Precedência: agente + tarefa › agente › tarefa › padrão. Sem rota, usa GEMINI_MODEL do ambiente." />
        <CardBody className="space-y-6">
          <AdminTable
            headers={["Agente", "Tarefa", "Modelo", "Entrada /1M", "Saída /1M", "Estado"]}
            rows={routes.map((r) => [r.agent, r.task_kind, r.model, r.input_price_per_mtok ?? "padrão", r.output_price_per_mtok ?? "padrão",
              <Badge key="st" tone={r.active ? "success" : "neutral"}>{r.active ? "ativa" : "inativa"}</Badge>])}
            empty="Nenhuma rota: todos os agentes usam o modelo padrão."
          />
          <RouteForm agents={AGENTS.map((a) => ({ key: a.key, label: `${a.name} · ${a.title}` }))} />
        </CardBody>
      </Card>
    </div>
  );
}
