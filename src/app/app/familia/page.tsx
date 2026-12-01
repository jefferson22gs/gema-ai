import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { HandCoins, Users } from "lucide-react";
import { ConfirmSettlement, DeleteExpense, SettleButton } from "@/components/app/family-actions";
import { SharedExpenseForm } from "@/components/app/shared-expense-form";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, PageHeader, Skeleton, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { localDateString } from "@/lib/time";
import { listSettlements, listSharedExpenses, myBalances } from "@/server/services/shared-expenses";
import { listMembers } from "@/server/services/workspaces";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Família" };

const MODE: Record<string, string> = { equal: "igual", exact: "valores", percent: "percentual" };

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  if (s.workspace.kind === "personal") {
    return (
      <EmptyState icon={<Users />} title="Despesas divididas ficam em um workspace de família"
        description="Crie um workspace de família (ou troque para ele) e convide as pessoas em Membros."
        action={<Link href="/app/membros" className={buttonVariants({ variant: "secondary" })}>Ir para Membros</Link>} />
    );
  }
  const { members, expenses, balances, settlements } = await db.asUser(s.userId, async (q) => ({
    members: await listMembers(q, ctx.workspaceId),
    expenses: await listSharedExpenses({ q, ctx }),
    balances: await myBalances({ q, ctx }),
    settlements: await listSettlements({ q, ctx }),
  }));
  const name = (id: string) => (id === s.userId ? "você" : members.find((m) => m.user_id === id)?.full_name?.split(" ")[0] ?? "membro");
  const pending = settlements.filter((x) => !x.confirmed_at);

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-6">
        <Card>
          <CardHeader title="Seus saldos" description="Só aparecem relações em que você participa: ninguém vê as contas entre outras duas pessoas." />
          <CardBody className="space-y-4">
            {balances.people.length ? (
              <>
                <p className="text-sm">
                  {balances.netCents >= 0 ? "No total, você tem a receber " : "No total, você deve "}
                  <strong className={balances.netCents >= 0 ? "text-success" : "text-danger"}>{formatCents(Math.abs(balances.netCents))}</strong>.
                </p>
                <ul className="divide-y divide-border">
                  {balances.people.map((p) => (
                    <li key={p.userId} className="space-y-2 py-3 text-sm">
                      <p>
                        {p.cents > 0 ? <>{name(p.userId)} deve a você <strong className="text-success">{formatCents(p.cents)}</strong></>
                          : <>Você deve a {name(p.userId)} <strong className="text-danger">{formatCents(-p.cents)}</strong></>}
                      </p>
                      {p.cents < 0 ? <SettleButton to={p.userId} cents={-p.cents} label={name(p.userId)} /> : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : <EmptyState icon={<HandCoins />} title="Tudo acertado" description="Nenhum saldo pendente com outros membros." />}
          </CardBody>
        </Card>

        {pending.length ? (
          <Card>
            <CardHeader title="Acertos aguardando confirmação" />
            <CardBody>
              <ul className="divide-y divide-border text-sm">
                {pending.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span>{name(x.from_user)} → {name(x.to_user)}: <strong>{formatCents(Number(x.amount_cents))}</strong>{x.note ? <span className="text-muted"> · {x.note}</span> : null}</span>
                    {x.to_user === s.userId ? <ConfirmSettlement id={x.id} /> : <Badge>aguardando {name(x.to_user)}</Badge>}
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <CardHeader title="Despesas compartilhadas" />
          <CardBody>
            {expenses.length ? (
              <ul className="divide-y divide-border text-sm">
                {expenses.map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="font-medium">{e.description}</span>
                      <span className="block text-xs text-muted">
                        {e.spent_on.split("-").reverse().join("/")} · pago por {name(e.paid_by)} · {e.participants} pessoa(s), divisão {MODE[e.split_mode]}
                        {e.my_share_cents !== null ? ` · sua parte ${formatCents(Number(e.my_share_cents))}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums">{formatCents(Number(e.amount_cents))}</span>
                      {e.can_delete ? <DeleteExpense id={e.id} label={e.description} /> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nenhuma despesa compartilhada ainda.</p>}
          </CardBody>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader title="Registrar despesa que você pagou" />
          <CardBody>
            <SharedExpenseForm meId={s.userId} today={localDateString(ctx.now, ctx.timezone)}
              members={members.map((m) => ({ id: m.user_id, name: m.full_name?.split(" ")[0] ?? "Membro" }))} />
          </CardBody>
        </Card>
        <Alert tone="neutral">Divisão calculada pelo App Assessor em centavos (a sobra de arredondamento vai sempre para a mesma pessoa). Seus lançamentos pessoais continuam privados.</Alert>
      </div>
    </div>
  );
}

export default function FamiliaPage() {
  return (
    <>
      <PageHeader title="Família" description="Despesas divididas, quem deve a quem e acertos confirmados." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content /></Suspense>
    </>
  );
}
