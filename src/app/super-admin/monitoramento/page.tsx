import { AdminTable } from "@/components/admin/table";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { integrationConfig } from "@/lib/env";
import { systemHealth } from "@/server/admin/control";
import { auditAdminView, webhookHealth } from "@/server/admin/queries";
import { requirePlatformAdmin } from "@/server/session";

const TONE = { ok: "success", degraded: "warning", down: "danger", not_configured: "neutral" } as const;
const LABEL = { ok: "ok", degraded: "atenção", down: "fora do ar", not_configured: "não configurado" } as const;

export default async function Monitoramento() {
  const s = await requirePlatformAdmin();
  await auditAdminView(s.userId, "monitoramento");
  const [health, rows] = await Promise.all([systemHealth(db), webhookHealth()]);
  const integrations = integrationConfig();
  return (
    <div className="space-y-6">
      <Card>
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
      <Card>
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
