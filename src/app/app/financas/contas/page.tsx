import type { Metadata } from "next";
import { Suspense } from "react";
import { Archive, Landmark } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { TransferForm } from "@/components/app/transfer-form";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { localDateString } from "@/lib/time";
import { ACCOUNT_KINDS, ACCOUNT_KIND_LABEL, listAccounts } from "@/server/services/accounts";
import { actorContext, requireSession } from "@/server/session";
import { archiveAccountAction, createAccountAction } from "../actions";

export const metadata: Metadata = { title: "Contas" };

async function Content() {
  const s = await requireSession();
  const ctx = actorContext(s);
  const list = await db.asUser(s.userId, (q) => listAccounts({ q, ctx }));
  const mine = list.filter((a) => a.owner_id === s.userId && !a.bank_linked);
  const total = list.reduce((t, a) => t + a.balance_cents, 0);
  return (
    <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
      <Card>
        <CardHeader title="Contas" description={list.length ? `Saldo registrado no App Assessor: ${formatCents(total)}` : undefined} />
        <CardBody>
          {list.length ? (
            <ul className="divide-y divide-border text-sm">
              {list.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-3">
                  <span>
                    {a.name}
                    <span className="block text-xs text-subtle">
                      {ACCOUNT_KIND_LABEL[a.kind] ?? a.kind}{a.bank_linked ? " · conectada ao banco (saldo oficial em Bancos)" : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className={`tabular-nums ${a.balance_cents < 0 ? "text-danger" : ""}`}>{formatCents(a.balance_cents)}</span>
                    {a.visibility === "workspace" ? <Badge>Compartilhada</Badge> : null}
                    {a.owner_id === s.userId && !a.bank_linked ? (
                      <form action={archiveAccountAction}>
                        <input type="hidden" name="id" value={a.id} />
                        <button className="text-subtle hover:text-danger" aria-label={`Arquivar ${a.name}`} title="Arquivar"><Archive className="size-4" /></button>
                      </form>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Landmark />} title="Nenhuma conta cadastrada" description="Cadastre carteira, conta corrente ou poupança para acompanhar saldos e registrar transferências." />
          )}
          <p className="mt-4 text-xs text-subtle">
            Saldo = saldo inicial + lançamentos pagos vinculados à conta. Transferências entre suas contas não contam como despesa nem receita.
          </p>
        </CardBody>
      </Card>
      <div className="space-y-6">
        <Card>
          <CardHeader title="Nova conta" />
          <CardBody>
            <ActionForm action={createAccountAction} submitLabel="Cadastrar conta">
              <Field label="Nome" htmlFor="acc-name"><Input id="acc-name" name="name" required maxLength={80} placeholder="Ex.: Nubank, Carteira" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tipo" htmlFor="acc-kind">
                  <Select id="acc-kind" name="kind" defaultValue="checking">
                    {ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{ACCOUNT_KIND_LABEL[k]}</option>)}
                  </Select>
                </Field>
                <Field label="Saldo inicial (R$)" htmlFor="acc-opening"><Input id="acc-opening" name="opening" inputMode="decimal" defaultValue="0" /></Field>
              </div>
              {s.workspace.kind !== "personal" ? (
                <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="shared" className="accent-[var(--gold)]" /> Compartilhar com membros deste workspace</label>
              ) : null}
            </ActionForm>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Transferir entre contas" description="Só entre contas suas cadastradas aqui." />
          <CardBody>
            {mine.length >= 2
              ? <TransferForm accounts={mine.map((a) => ({ id: a.id, name: a.name }))} today={localDateString(ctx.now, ctx.timezone)} />
              : <p className="text-sm text-muted">Cadastre ao menos duas contas suas (não conectadas ao banco) para transferir.</p>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export default function ContasPage() {
  return (
    <>
      <PageHeader title="Contas" />
      <Suspense fallback={<Skeleton className="h-72" />}><Content /></Suspense>
    </>
  );
}
