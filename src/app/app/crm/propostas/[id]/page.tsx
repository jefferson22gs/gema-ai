import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { CrmActionButton } from "@/components/app/crm-action-button";
import { CrmProposalEditor } from "@/components/app/crm-proposal-editor";
import { Alert, Badge, Card, CardBody, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { formatCents } from "@/lib/money";
import { PROPOSAL_STATUS_LABEL, formatQuantity, nextStatuses, type ProposalStatus } from "@/server/finance/proposal";
import { getAccount, getProposal } from "@/server/services/crm";
import { deleteProposalAction, setProposalStatusAction } from "../../actions";
import { STATUS_TONE, formatDate, loadCrm } from "../../shared";

export const metadata: Metadata = { title: "Proposta" };

const ACTION_LABEL: Record<ProposalStatus, string> = {
  draft: "Voltar para rascunho", sent: "Marcar como enviada", accepted: "Marcar como aceita", rejected: "Marcar como recusada", expired: "Marcar como expirada",
};

async function Content({ params }: { params: PageProps<"/app/crm/propostas/[id]">["params"] }) {
  const { id } = await params;
  const loaded = await loadCrm();
  if (!loaded.ok) return loaded.view;
  const { access, run } = loaded.c;
  const data = await run(async (d) => {
    const p = await getProposal(d, id);
    if (!p) return null;
    return { ...p, account: await getAccount(d, p.proposal.account_id) };
  });
  if (!data) notFound();
  const { proposal: p, items, account } = data;
  const editable = access.write && p.status === "draft";

  return (
    <div className="space-y-6">
      <Link href={`/app/crm/clientes/${p.account_id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {account?.name ?? "Cliente"}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Proposta #{p.number} · {p.title}</h2>
        <Badge tone={STATUS_TONE[p.effective_status]}>{PROPOSAL_STATUS_LABEL[p.effective_status]}</Badge>
      </div>
      {p.effective_status === "expired" && p.status !== "expired" ? (
        <Alert tone="warning">A validade desta proposta venceu em {formatDate(p.valid_until)}. Para reenviar, volte para rascunho e ajuste a validade.</Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardHeader title={editable ? "Editar itens" : "Itens"} description={`Emitida em ${formatDate(p.issued_on)} · válida até ${formatDate(p.valid_until)}`} />
          <CardBody>
            {editable ? (
              <CrmProposalEditor id={p.id} title={p.title} validUntil={p.valid_until} notes={p.notes} discountCents={Number(p.discount_cents)}
                items={items.map((i) => ({ description: i.description, quantity_milli: Number(i.quantity_milli), unit_price_cents: Number(i.unit_price_cents) }))} />
            ) : (
              <div className="space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Itens da proposta</caption>
                    <thead className="text-left text-xs text-muted">
                      <tr><th scope="col" className="py-2 font-medium">Descrição</th><th scope="col" className="py-2 text-right font-medium">Qtd.</th>
                        <th scope="col" className="py-2 text-right font-medium">Preço unit.</th><th scope="col" className="py-2 text-right font-medium">Total</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {items.map((i) => (
                        <tr key={i.id}>
                          <td className="py-2">{i.description}</td>
                          <td className="py-2 text-right tabular-nums">{formatQuantity(Number(i.quantity_milli))}</td>
                          <td className="py-2 text-right tabular-nums">{formatCents(Number(i.unit_price_cents))}</td>
                          <td className="py-2 text-right tabular-nums">{formatCents(Number(i.line_total_cents))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {p.notes ? <p className="text-sm text-muted">{p.notes}</p> : null}
              </div>
            )}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Totais" />
            <CardBody>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums">{formatCents(Number(p.subtotal_cents))}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Desconto</dt><dd className="tabular-nums">{formatCents(Number(p.discount_cents))}</dd></div>
                <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatCents(Number(p.total_cents))}</dd></div>
              </dl>
              <p className="mt-3 text-[11px] text-subtle">Total calculado pelo App Assessor em centavos (quantidade × preço, arredondado no centavo).</p>
            </CardBody>
          </Card>

          {access.write ? (
            <Card>
              <CardHeader title="Status" />
              <CardBody className="flex flex-wrap gap-2">
                {nextStatuses(p.status).map((to) => (
                  <CrmActionButton key={to} action={setProposalStatusAction} fields={{ id: p.id, status: to }}
                    variant={to === "accepted" ? "primary" : to === "rejected" ? "danger" : "secondary"}>{ACTION_LABEL[to]}</CrmActionButton>
                ))}
                {nextStatuses(p.status).length === 0 ? <p className="text-sm text-muted">Proposta finalizada.</p> : null}
                {access.delete && p.status === "draft" ? (
                  <CrmActionButton action={deleteProposalAction} fields={{ id: p.id, accountId: p.account_id }} variant="ghost" confirm="Excluir este rascunho de proposta?">Excluir rascunho</CrmActionButton>
                ) : null}
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function PropostaPage(props: PageProps<"/app/crm/propostas/[id]">) {
  return (
    <>
      <PageHeader title="CRM" description="Proposta comercial." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content params={props.params} /></Suspense>
    </>
  );
}
