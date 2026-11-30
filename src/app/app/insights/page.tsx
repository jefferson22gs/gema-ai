import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Lightbulb } from "lucide-react";
import { InsightCard } from "@/components/app/insight-card";
import { InsightRefresh } from "@/components/app/insight-refresh";
import { Card, CardBody, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { listInsights } from "@/server/services/insights";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Insights" };

async function Feed({ searchParams }: { searchParams: PageProps<"/app/insights">["searchParams"] }) {
  const sp = await searchParams;
  const all = sp.ver === "todos";
  const s = await requireSession();
  const ctx = actorContext(s);
  const insights = await db.asUser(s.userId, (q) => listInsights({ q, ctx }, all ? "all" : "new"));
  return (
    <div className="space-y-4">
      <nav aria-label="Filtro de insights" className="flex gap-3 text-sm">
        <Link href="/app/insights" aria-current={!all ? "page" : undefined} className={!all ? "font-medium text-fg" : "text-muted hover:text-fg"}>Novos</Link>
        <Link href="/app/insights?ver=todos" aria-current={all ? "page" : undefined} className={all ? "font-medium text-fg" : "text-muted hover:text-fg"}>Todos</Link>
      </nav>
      {insights.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {insights.map((i) => (
            <InsightCard key={i.id} i={{
              id: i.id, title: i.title, explanation: i.explanation, severity: i.severity, status: i.status, confidence: i.confidence,
              computedAtLabel: formatDateTime(i.source.computedAt ?? i.created_at, ctx.timezone), taskId: i.task_id, source: i.source,
            }} />
          ))}
        </div>
      ) : (
        <Card><CardBody>
          <EmptyState icon={<Lightbulb />} title={all ? "Nenhum insight ainda" : "Nada novo por aqui"}
            description="Os insights são calculados com os seus lançamentos, cartões, metas e documentos. Sem dados suficientes, nada é inventado." />
        </CardBody></Card>
      )}
    </div>
  );
}

export default function InsightsPage(props: PageProps<"/app/insights">) {
  return (
    <>
      <PageHeader
        title="Insights"
        description="Alertas calculados de forma determinística, com a origem de cada número. Dispense ou transforme em tarefa."
        actions={<InsightRefresh />}
      />
      <Suspense fallback={<Skeleton className="h-96" />}><Feed searchParams={props.searchParams} /></Suspense>
    </>
  );
}
