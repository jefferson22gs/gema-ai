import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquareText, ShieldCheck } from "lucide-react";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/primitives";
import { LIMITS, tracksWithAgents } from "@/server/ai/capabilities";
import { TOOLS } from "@/server/ai/tools";

export const metadata: Metadata = { title: "O que posso pedir ao App Assessor?" };

export default function PedidosPage() {
  const tracks = tracksWithAgents();
  return (
    <>
      <PageHeader title="O que posso pedir ao App Assessor?" description="Exemplos reais, cada um ligado a uma ação que o sistema executa de verdade. Toque para levar ao assistente e revisar antes de enviar." />
      <div className="grid gap-4 lg:grid-cols-2">
        {tracks.map((t) => (
          <Card key={t.agent}>
            <CardHeader title={t.title} description={`Agente ${t.agentName} · ${t.agentTitle}`} />
            <CardBody>
              <ul className="space-y-2">
                {t.examples.map((e) => (
                  <li key={e.say}>
                    <Link href={`/app/assistente?sugestao=${encodeURIComponent(e.say)}`}
                      className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:border-gold/60 hover:bg-surface-2">
                      <MessageSquareText className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
                      <span>
                        “{e.say}”
                        {e.note ? <span className="block text-xs text-subtle">{e.note}</span> : null}
                        {TOOLS.get(e.tool)!.risk >= 3 ? <span className="block text-xs text-warning">Pede sua confirmação antes de executar.</span> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ))}
        <Card className="lg:col-span-2">
          <CardHeader title="O que o App Assessor não faz" />
          <CardBody>
            <ul className="space-y-2 text-sm text-muted">
              {LIMITS.map((l) => <li key={l} className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{l}</li>)}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
