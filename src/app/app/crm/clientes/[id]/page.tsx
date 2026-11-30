import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, FileText } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { CrmActionButton } from "@/components/app/crm-action-button";
import { CrmStageSelect } from "@/components/app/crm-stage-select";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from "@/components/ui/primitives";
import { formatCents } from "@/lib/money";
import { PROPOSAL_STATUS_LABEL } from "@/server/finance/proposal";
import { getAccount, listOpportunities, listProposals, listStages } from "@/server/services/crm";
import { archiveAccountAction, createOpportunityAction, createProposalAction, deleteOpportunityAction, updateAccountAction } from "../../actions";
import { STATUS_TONE, formatDate, loadCrm, memberName } from "../../shared";

export const metadata: Metadata = { title: "Cliente" };

async function Content({ params }: { params: PageProps<"/app/crm/clientes/[id]">["params"] }) {
  const { id } = await params;
  const loaded = await loadCrm();
  if (!loaded.ok) return loaded.view;
  const { s, access, members, run } = loaded.c;
  const data = await run(async (d) => {
    const account = await getAccount(d, id);
    if (!account) return null;
    return { account, opportunities: await listOpportunities(d, { accountId: id }), proposals: await listProposals(d, { accountId: id }), stages: await listStages(d) };
  });
  if (!data) notFound();
  const { account: a, opportunities, proposals, stages } = data;
  const stageName = (sid: string) => stages.find((st) => st.id === sid)?.name ?? "—";
  const stageOptions = stages.map((st) => ({ id: st.id, name: st.name, outcome: st.outcome }));

  return (
    <div className="space-y-6">
      <Link href="/app/crm/clientes" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> Clientes e leads</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">{a.name}</h2>
        <Badge tone={a.kind === "customer" ? "success" : "gold"}>{a.kind === "customer" ? "cliente" : "lead"}</Badge>
        <span className="text-sm text-muted">Em aberto: <strong className="tabular-nums text-fg">{formatCents(Number(a.open_cents))}</strong></span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Oportunidades" />
            <CardBody>
              {opportunities.length ? (
                <ul className="divide-y divide-border">
                  {opportunities.map((o) => (
                    <li key={o.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_14rem]">
                      <span>
                        <span className="font-medium">{o.title}</span>
                        <span className="block text-xs text-muted">
                          <span className="tabular-nums text-fg">{formatCents(Number(o.amount_cents))}</span> · previsão {formatDate(o.expected_close_on)} · {memberName(members, o.assignee_id, s.userId)}
                        </span>
                        {o.lost_reason ? <span className="block text-xs text-danger">Motivo da perda: {o.lost_reason}</span> : null}
                      </span>
                      <span className="space-y-1">
                        {access.write ? <CrmStageSelect id={o.id} title={o.title} stageId={o.stage_id} stages={stageOptions} /> : <Badge>{stageName(o.stage_id)}</Badge>}
                        {access.delete ? <CrmActionButton action={deleteOpportunityAction} fields={{ id: o.id }} variant="ghost" confirm={`Remover a oportunidade “${o.title}”?`}>Remover</CrmActionButton> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">Nenhuma oportunidade para este cliente.</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Propostas" />
            <CardBody className="space-y-4">
              {proposals.length ? (
                <ul className="divide-y divide-border">
                  {proposals.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <Link href={`/app/crm/propostas/${p.id}`} className="min-w-0 hover:text-gold">
                        <span className="font-medium">#{p.number} · {p.title}</span>
                        <span className="block text-xs text-muted">emitida {formatDate(p.issued_on)} · válida até {formatDate(p.valid_until)}</span>
                      </Link>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge tone={STATUS_TONE[p.effective_status]}>{PROPOSAL_STATUS_LABEL[p.effective_status]}</Badge>
                        <span className="tabular-nums">{formatCents(Number(p.total_cents))}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState icon={<FileText />} title="Nenhuma proposta" description={access.write ? "Crie uma proposta abaixo e adicione os itens." : undefined} />}
              {access.write ? (
                <ActionForm action={createProposalAction} submitLabel="Criar proposta" className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                  <input type="hidden" name="accountId" value={a.id} />
                  <Field label="Título" htmlFor="np-title"><Input id="np-title" name="title" required maxLength={200} /></Field>
                  <Field label="Válida até" htmlFor="np-valid" hint="Padrão: 15 dias"><Input id="np-valid" name="validUntil" type="date" /></Field>
                  <Field label="Oportunidade (opcional)" htmlFor="np-opp">
                    <Select id="np-opp" name="opportunityId"><option value="">—</option>{opportunities.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</Select>
                  </Field>
                </ActionForm>
              ) : null}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          {access.write ? (
            <Card>
              <CardHeader title="Nova oportunidade" />
              <CardBody>
                <ActionForm action={createOpportunityAction} submitLabel="Criar oportunidade">
                  <input type="hidden" name="accountId" value={a.id} />
                  <Field label="Título" htmlFor="co-title"><Input id="co-title" name="title" required maxLength={200} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Valor (R$)" htmlFor="co-amount"><Input id="co-amount" name="amount" inputMode="decimal" /></Field>
                    <Field label="Previsão" htmlFor="co-close"><Input id="co-close" name="expectedCloseOn" type="date" /></Field>
                  </div>
                  <Field label="Responsável" htmlFor="co-assignee">
                    <Select id="co-assignee" name="assigneeId" defaultValue={s.userId}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
                  </Field>
                </ActionForm>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Dados do cliente" />
            <CardBody>
              {access.write ? (
                <ActionForm action={updateAccountAction} submitLabel="Salvar" resetOnSuccess={false}>
                  <input type="hidden" name="id" value={a.id} />
                  <Field label="Nome" htmlFor="ed-name"><Input id="ed-name" name="name" required maxLength={160} defaultValue={a.name} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Tipo" htmlFor="ed-kind"><Select id="ed-kind" name="kind" defaultValue={a.kind}><option value="lead">Lead</option><option value="customer">Cliente</option></Select></Field>
                    <Field label="Origem" htmlFor="ed-source"><Input id="ed-source" name="source" maxLength={60} defaultValue={a.source ?? ""} /></Field>
                  </div>
                  <Field label="Empresa" htmlFor="ed-company"><Input id="ed-company" name="company" maxLength={160} defaultValue={a.company ?? ""} /></Field>
                  <Field label="E-mail" htmlFor="ed-email"><Input id="ed-email" name="email" type="email" defaultValue={a.email ?? ""} /></Field>
                  <Field label="Telefone" htmlFor="ed-phone"><Input id="ed-phone" name="phone" inputMode="tel" defaultValue={a.phone_e164 ?? ""} /></Field>
                  <Field label="CPF/CNPJ" htmlFor="ed-tax"><Input id="ed-tax" name="taxId" inputMode="numeric" defaultValue={a.tax_id ?? ""} /></Field>
                  <Field label="Responsável" htmlFor="ed-resp">
                    <Select id="ed-resp" name="responsibleId" defaultValue={a.responsible_id ?? ""}><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
                  </Field>
                  <Field label="Observações" htmlFor="ed-notes"><Textarea id="ed-notes" name="notes" rows={3} maxLength={4000} defaultValue={a.notes ?? ""} /></Field>
                </ActionForm>
              ) : (
                <dl className="space-y-1 text-sm">
                  {[["Empresa", a.company], ["E-mail", a.email], ["Telefone", a.phone_e164], ["CPF/CNPJ", a.tax_id], ["Origem", a.source], ["Responsável", memberName(members, a.responsible_id, s.userId)]].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd>{v || "—"}</dd></div>
                  ))}
                  {a.notes ? <p className="pt-2 text-muted">{a.notes}</p> : null}
                </dl>
              )}
              {access.delete ? (
                <div className="mt-4 border-t border-border pt-4">
                  <CrmActionButton action={archiveAccountAction} fields={{ id: a.id }} variant="danger" confirm={`Arquivar ${a.name}? O cliente deixa de aparecer nas listas.`}>Arquivar cliente</CrmActionButton>
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function ClientePage(props: PageProps<"/app/crm/clientes/[id]">) {
  return (
    <>
      <PageHeader title="CRM" description="Detalhe do cliente, oportunidades e propostas." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content params={props.params} /></Suspense>
    </>
  );
}
