import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Plane } from "lucide-react";
import { TripForm } from "@/components/app/trip-forms";
import { Badge, Card, CardBody, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { localDateString } from "@/lib/time";
import { myPermissions } from "@/server/services/members";
import { listTrips } from "@/server/services/trips";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Viagens" };

const br = (d: string) => d.split("-").reverse().join("/");

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  const { trips, perms } = await db.asUser(s.userId, async (q) => ({ trips: await listTrips({ q, ctx }), perms: await myPermissions(q, ctx.workspaceId) }));
  const today = localDateString(ctx.now, ctx.timezone);
  const canCreate = (perms.calendar ?? []).includes("write") && s.workspace.role !== "viewer";
  const shared = s.workspace.kind !== "personal";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <Card>
        <CardHeader title="Suas viagens" description={shared ? "Viagens compartilhadas aparecem para o workspace; privadas, só para você e os participantes." : undefined} />
        <CardBody>
          {trips.length ? (
            <ul className="divide-y divide-border">
              {trips.map((t) => {
                const phase = t.ends_on < today ? "past" : t.starts_on <= today ? "now" : "next";
                return (
                  <li key={t.id}>
                    <Link href={`/app/viagens/${t.id}`} className="flex items-center justify-between gap-3 py-3 hover:opacity-90">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{t.name}</p>
                        <p className="text-xs text-muted">{t.destination} · {br(t.starts_on)} – {br(t.ends_on)}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        {t.visibility === "private" && shared ? <Badge>Privada</Badge> : null}
                        {t.participant_count ? <Badge>{t.participant_count + 1} pessoas</Badge> : null}
                        <Badge tone={phase === "now" ? "gold" : phase === "next" ? "success" : "neutral"}>{phase === "now" ? "Em andamento" : phase === "next" ? "Próxima" : "Concluída"}</Badge>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={<Plane />} title="Nenhuma viagem" description="Planeje roteiro dia a dia, orçamento por categoria comparado ao gasto real e checklist de documentos e mala." />
          )}
        </CardBody>
      </Card>
      {canCreate ? (
        <Card className="h-fit">
          <CardHeader title="Nova viagem" />
          <CardBody><TripForm shared={shared} /></CardBody>
        </Card>
      ) : null}
    </div>
  );
}

export default function ViagensPage() {
  return (
    <>
      <PageHeader title="Viagens" description="Roteiro, orçamento e checklist em um só lugar." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content /></Suspense>
    </>
  );
}
