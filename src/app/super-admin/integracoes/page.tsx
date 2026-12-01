import Link from "next/link";
import { connection } from "next/server";
import { AdminTable } from "@/components/admin/table";
import { Alert, Badge, Card, CardBody, CardHeader, StatusPill } from "@/components/ui/primitives";
import { integrationConfig } from "@/lib/env";
import { formatDateTime } from "@/lib/time";
import { runIntegrationChecks } from "@/server/admin/integration-checks";
import { auditAdminView } from "@/server/admin/queries";
import { requirePlatformAdmin } from "@/server/session";

const TONE = { ok: "success", falhou: "danger", nao_configurado: "neutral" } as const;
const LABEL = { ok: "Funcionando", falhou: "Falhou", nao_configurado: "Não configurado" } as const;

/** Central de Integrações (V5 §10). Segredos ficam só no ambiente do servidor; aqui nunca aparece valor nenhum. */
export default async function Integracoes({ searchParams }: PageProps<"/super-admin/integracoes">) {
  await connection();
  const s = await requirePlatformAdmin();
  await auditAdminView(s.userId, "integracoes");
  const sp = await searchParams;
  const testing = sp.testar === "1";
  const checks = testing ? await runIntegrationChecks() : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Central de Integrações</h1>
          <p className="mt-1 text-sm text-muted">Credenciais só no ambiente do servidor (Vercel). Esta tela nunca exibe valores.</p>
        </div>
        <Link href="/super-admin/integracoes?testar=1" className="rounded-lg bg-gold px-4 py-2 text-sm font-medium text-on-gold">Testar conexões agora</Link>
      </div>

      {checks ? (
        <AdminTable
          headers={["Provedor", "Finalidade", "Ambiente", "Resultado", "Diagnóstico", "Verificado em", "Como configurar"]}
          rows={checks.map((c) => [
            c.key, c.purpose, c.environment,
            <Badge key="r" tone={TONE[c.result]}>{LABEL[c.result]}</Badge>,
            c.detail, formatDateTime(c.checkedAt, "America/Sao_Paulo"), <span key="i" className="text-xs">{c.instructions}</span>,
          ])}
        />
      ) : (
        <Alert tone="neutral">O teste faz chamadas somente leitura a cada provedor com as credenciais do servidor. Clique em &quot;Testar conexões agora&quot;.</Alert>
      )}

      <AdminTable
        headers={["Integração", "Configuração", "Variáveis ausentes", "Observação"]}
        rows={integrationConfig().map((i) => [i.label, <StatusPill key="s" status={i.configured ? "connected" : "not_configured"} />, i.missing.join(", ") || "—", i.note ?? "—"])}
      />

      <Card>
        <CardHeader title="Rotação de credenciais" />
        <CardBody className="space-y-2 text-sm text-muted">
          <p>1. Gere a credencial nova no painel do provedor. 2. Atualize a variável na Vercel (Settings → Environment Variables). 3. Republique. 4. Clique em &quot;Testar conexões agora&quot;. 5. Revogue a credencial antiga no provedor.</p>
          <p>Nunca envie chaves por chat, e-mail ou commit. Credenciais expostas devem ser revogadas pelo responsável da conta.</p>
        </CardBody>
      </Card>
    </div>
  );
}
