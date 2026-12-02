import { AdminTable } from "@/components/admin/table";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { integrationConfig } from "@/lib/env";
import { listDeadJobs, systemHealth } from "@/server/admin/control";
import { requeueJobAction } from "./actions";
import { auditAdminView, webhookHealth } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";

const TONE = { ok: "success", degraded: "warning", down: "danger", not_configured: "neutral" } as const;
const LABEL = { ok: "ok", degraded: "atenção", down: "fora do ar", not_configured: "não configurado" } as const;

export default async function Monitoramento() {
  const s = await requireAdminPermission("operations.read");
  await auditAdminView(s.userId, "monitoramento");
  const [health, rows, dead] = await Promise.all([systemHealth(db), webhookHealth(), listDeadJobs(db)]);
  const integrations = integrationConfig();
  return (
    <div className="space-y-6">
      <Card data-tour="monitoring-health">
        <CardHeader title="Saúde do sistema" description="Medida a partir do próprio banco (filas, notificações, webhooks, IA). Integrações externas não são chamadas aqui." />
        <CardBody>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {health.map((h) => (
              <li key={h.key} className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{h.label}</span><Badge tone={TONE[h.status]}>{LABEL[h.status]}</Badge></div>
                <p className="mt-1 text-xs text-muted">{h.detail}</p>
              </li>
            ))}
            {integrations.map((i) => (
              <li key={i.key} className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{i.label}</span>
                  <Badge tone={i.configured ? "success" : "neutral"}>{i.configured ? "configurado" : "não configurado"}</Badge></div>
                <p className="mt-1 text-xs text-muted">Credenciais presentes não significam integração homologada.</p>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
      <Card data-tour="monitoring-dead">
        <CardHeader title="Fila: jobs mortos (dead-letter)" description="Esgotaram as tentativas. O conteúdo do job não é exibido (pode ter dados pessoais). Reprocessar zera as tentativas e fica na auditoria." />
        <CardBody>
          {dead.length ? (
            <ul className="divide-y divide-border text-sm">
              {dead.map((j) => (
                <li key={j.id} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="font-medium">{j.kind}</span>
                    <span className="ml-2 text-xs text-subtle">{j.attempts} tentativa(s) · {new Date(j.updated_at).toLocaleString("pt-BR")}</span>
                    {j.last_error ? <span className="block truncate text-xs text-muted" title={j.last_error}>{j.last_error}</span> : null}
                  </span>
                  <form action={requeueJobAction}>
                    <input type="hidden" name="id" value={j.id} />
                    <button className="shrink-0 rounded-md border border-border px-2 py-1 text-xs hover:border-gold/60">Reprocessar</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhum job morto.</p>}
        </CardBody>
      </Card>
      <Card data-tour="monitoring-webhooks">
        <CardHeader title="Webhooks (7 dias)" />
        <CardBody>
          <AdminTable
            headers={["Webhook", "Recebidos", "Assinatura inválida", "Falhas", "Último"]}
            rows={rows.map((r) => [r.provider, r.total, r.rejected, r.failed, r.last_at ? new Date(r.last_at).toLocaleString("pt-BR") : "—"])}
            empty="Nenhum webhook recebido nos últimos 7 dias."
          />
        </CardBody>
      </Card>
    </div>
  );
}
