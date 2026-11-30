import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { TripBudget, TripChecklist, TripDeleteButton, TripExpenses, TripForm, TripItinerary, TripParticipants } from "@/components/app/trip-forms";
import { Badge, Card, CardBody, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { DOCUMENT_KIND_LABEL, isDocumentKind } from "@/server/services/document-library";
import {
  CHECKLIST_SECTION_LABEL, CHECKLIST_SECTIONS, CHECKLIST_SUGGESTIONS, getTrip, linkableDocuments, linkableTransactions, listChecklist, listItinerary,
  listParticipants, listTripExpenses, tripBudget, tripDays, tripPermissions,
} from "@/server/services/trips";
import { listMembers } from "@/server/services/workspaces";
import { TRIP_CATEGORIES, TRIP_CATEGORY_LABEL, isTripCategory } from "@/server/travel/budget";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Viagem" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const br = (d: string) => d.split("-").reverse().join("/");
const dayLabel = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "short" }).format(new Date(Date.UTC(y, m - 1, day)));
};
const CATEGORY_OPTIONS = TRIP_CATEGORIES.map((c) => ({ value: c, label: TRIP_CATEGORY_LABEL[c] }));
const SECTION_OPTIONS = CHECKLIST_SECTIONS.map((s) => ({ value: s, label: CHECKLIST_SECTION_LABEL[s] }));

async function Trip({ params }: { params: PageProps<"/app/viagens/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const s = await requireSession();
  const ctx = actorContext(s);
  const data = await db.asUser(s.userId, async (q) => {
    const deps = { q, ctx };
    const trip = await getTrip(deps, id);
    if (!trip) return null;
    const perms = await tripPermissions(deps, id);
    return {
      trip,
      perms,
      participants: await listParticipants(deps, id),
      members: perms.canManage ? await listMembers(q, ctx.workspaceId) : [],
      itinerary: await listItinerary(deps, id),
      budget: await tripBudget(deps, id),
      expenses: await listTripExpenses(deps, id),
      linkable: perms.canEdit ? await linkableTransactions(deps, trip) : [],
      checklist: await listChecklist(deps, id),
      documents: perms.canEdit ? await linkableDocuments(deps) : [],
    };
  });
  if (!data) notFound();
  const { trip, perms, participants, members, itinerary, budget, expenses, linkable, checklist, documents } = data;
  const shared = s.workspace.kind !== "personal";
  const days = tripDays(trip.starts_on, trip.ends_on).map((d) => ({ value: d, label: dayLabel(d) }));
  const inTrip = new Set([trip.owner_id, ...participants.map((p) => p.user_id)]);
  const money = (c: number) => formatCents(c, trip.currency);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href="/app/viagens" className="inline-flex items-center gap-1 text-muted hover:text-fg"><ArrowLeft className="size-4" aria-hidden />Viagens</Link>
        <span className="text-subtle">·</span>
        <span className="text-muted">{trip.destination} · {br(trip.starts_on)} – {br(trip.ends_on)} · {days.length} dia(s)</span>
        {trip.visibility === "private" && shared ? <Badge>Privada</Badge> : null}
        {!perms.canEdit ? <Badge>Somente leitura</Badge> : null}
      </div>
      {trip.notes ? <p className="whitespace-pre-line text-sm text-muted">{trip.notes}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Roteiro" description="Horários no fuso local do destino." />
            <CardBody>
              <TripItinerary tripId={trip.id} days={days} canEdit={perms.canEdit}
                items={itinerary.map((i) => ({ id: i.id, day: i.day, startsAt: i.starts_at, title: i.title, place: i.place, notes: i.notes }))} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Orçamento: planejado x real" description="O real soma os lançamentos vinculados à viagem (estornos abatem)." />
            <CardBody className="space-y-6">
              <TripBudget
                tripId={trip.id}
                canEdit={perms.canEdit}
                categories={CATEGORY_OPTIONS}
                totals={{ planned: money(budget.plannedCents), spent: money(budget.spentCents), remaining: money(budget.remainingCents), remainingNegative: budget.remainingCents < 0, percentUsed: budget.percentUsed }}
                lines={budget.lines.map((l) => ({
                  category: l.category, label: TRIP_CATEGORY_LABEL[l.category], planned: money(l.plannedCents), spent: money(l.spentCents),
                  remaining: money(l.remainingCents), remainingNegative: l.remainingCents < 0, percentUsed: l.percentUsed, status: l.status, hasPlan: l.plannedCents > 0,
                }))}
              />
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-subtle">Gastos vinculados</h3>
                <TripExpenses
                  tripId={trip.id}
                  canEdit={perms.canEdit}
                  categories={CATEGORY_OPTIONS}
                  expenses={expenses.map((e) => ({
                    id: e.id,
                    description: e.description,
                    date: e.occurred_on ? br(e.occurred_on) : null,
                    amount: e.description !== null && e.amount_cents !== null ? money(e.amount_cents) : null,
                    categoryLabel: isTripCategory(e.category) ? TRIP_CATEGORY_LABEL[e.category] : e.category,
                    canUnlink: e.linked_by === s.userId || perms.canManage,
                  }))}
                  linkable={linkable.map((t) => ({ id: t.id, label: `${br(t.occurred_on)} · ${t.description} · ${money(t.amount_cents)}` }))}
                />
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Checklist" description="Documentos, mala e pendências antes de ir." />
            <CardBody>
              <TripChecklist
                tripId={trip.id}
                canEdit={perms.canEdit}
                sections={SECTION_OPTIONS}
                suggestions={CHECKLIST_SUGGESTIONS}
                documents={documents.map((d) => ({ id: d.id, name: `${d.name}${isDocumentKind(d.kind) ? ` (${DOCUMENT_KIND_LABEL[d.kind]})` : ""}` }))}
                items={checklist.map((c) => ({ id: c.id, section: c.section, label: c.label, documentId: c.document_id, documentName: c.document_name, checked: !!c.checked_at, by: c.checked_by_name }))}
              />
            </CardBody>
          </Card>
          {shared ? (
            <Card>
              <CardHeader title="Participantes" description="Participantes veem e editam roteiro, orçamento e checklist (se tiverem permissão de agenda)." />
              <CardBody>
                <TripParticipants
                  tripId={trip.id}
                  selfId={s.userId}
                  canManage={perms.canManage}
                  participants={participants.map((p) => ({ userId: p.user_id, name: p.name }))}
                  candidates={members.filter((m) => !inTrip.has(m.user_id)).map((m) => ({ userId: m.user_id, name: m.full_name }))}
                />
              </CardBody>
            </Card>
          ) : null}
          {perms.canManage ? (
            <Card>
              <CardHeader title="Dados da viagem" />
              <CardBody className="space-y-4">
                <TripForm shared={shared} trip={{ id: trip.id, name: trip.name, destination: trip.destination, startsOn: trip.starts_on, endsOn: trip.ends_on, notes: trip.notes, visibility: trip.visibility }} />
                <TripDeleteButton tripId={trip.id} />
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

async function TripTitle({ params }: { params: PageProps<"/app/viagens/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return <PageHeader title="Viagem" />;
  const s = await requireSession();
  const ctx = actorContext(s);
  const trip = await db.asUser(s.userId, (q) => getTrip({ q, ctx }, id));
  return <PageHeader title={trip?.name ?? "Viagem"} />;
}

export default function ViagemPage(props: PageProps<"/app/viagens/[id]">) {
  return (
    <>
      <Suspense fallback={<PageHeader title="Viagem" />}><TripTitle params={props.params} /></Suspense>
      <Suspense fallback={<Skeleton className="h-96" />}><Trip params={props.params} /></Suspense>
    </>
  );
}
