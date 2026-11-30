import type { Metadata } from "next";
import { Suspense } from "react";
import { Repeat } from "lucide-react";
import { HabitCard } from "@/components/app/habit-card";
import { HabitForm } from "@/components/app/habit-form";
import { Card, CardBody, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { listHabits } from "@/server/services/habits";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Hábitos" };

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  const habits = await db.asUser(s.userId, (q) => listHabits({ q, ctx }));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-3">
        {habits.length ? habits.map((h) => (
          <HabitCard key={h.id} h={{ id: h.id, name: h.name, frequency: h.frequency, canEdit: h.owner_id === s.userId, recent: h.recent, ...h.stats }} />
        )) : <Card><CardBody><EmptyState icon={<Repeat />} title="Nenhum hábito" description="Crie um hábito ou diga ao assistente: “marquei academia hoje”." /></CardBody></Card>}
      </div>
      <Card className="h-fit">
        <CardHeader title="Novo hábito" description="A sequência conta dias (ou semanas que bateram a meta) seguidos. Hoje ainda em aberto não quebra a sequência." />
        <CardBody><HabitForm shared={s.workspace.kind !== "personal"} /></CardBody>
      </Card>
    </div>
  );
}

export default function HabitosPage() {
  return (
    <>
      <PageHeader title="Hábitos" description="Constância visível, sem culpa: marque o dia e acompanhe a sequência." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content /></Suspense>
    </>
  );
}
