import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Target } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { CrmActionButton } from "@/components/app/crm-action-button";
import { CrmStageSelect } from "@/components/app/crm-stage-select";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui/primitives";
import { formatCents } from "@/lib/money";
import { listAccounts, listStages, pipeline } from "@/server/services/crm";
import { archiveStageAction, createOpportunityAction, createStageAction, updateStageAction } from "./actions";
import { CrmTabs, formatDate, loadCrm, memberName } from "./shared";

export const metadata: Metadata = { title: "CRM" };

const OUTCOME_TONE = { open: "neutral", won: "success", lost: "danger" } as const;

async function Content() {
  const loaded = await loadCrm();
  if (!loaded.ok) return loaded.view;
  const { s, access, members, run } = loaded.c;
  const { summary, accounts, stages } = await run(async (d) => ({
    summary: await pipeline(d),
    accounts: await listAccounts(d, { limit: 500 }),
    stages: await listStages(d),
  }));
  const stageOptions = stages.map((st) => ({ id: st.id, name: st.name, outcome: st.outcome }));
  const hasAny = summary.columns.some((c) => c.count > 0);

  return (
    <div className="space-y-6">
      <section aria-label="Resumo do pipeline" className="grid gap-3 sm:grid-cols-4">
        <Card><CardBody><p className="text-xs text-muted">Em aberto</p><p className="text-lg font-semibold tabular-nums">{formatCents(summary.openCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">Ganho</p><p className="text-lg font-semibold tabular-nums text-success">{formatCents(summary.wonCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">Perdido</p><p className="text-lg font-semibold tabular-nums text-danger">{formatCents(summary.lostCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">Taxa de conversão</p><p className="text-lg font-semibold tabular-nums">{summary.winRateBp === null ? "—" : `${(summary.winRateBp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</p></CardBody></Card>
      </section>

      {!hasAny ? (
        <EmptyState icon={<Target />} title="Nenhuma oportunidade ainda"
          description={accounts.length ? "Crie a primeira oportunidade ao lado para começar o pipeline." : "Cadastre um cliente ou lead em “Clientes e leads” e depois crie uma oportunidade."} />
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
        <section aria-label="Pipeline por estágio" className="flex gap-4 overflow-x-auto pb-2">
          {summary.columns.map((col) => (
            <div key={col.stage.id} className="w-64 shrink-0">
              <h2 className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold">
                <span className="flex items-center gap-2">{col.stage.name}<Badge tone={OUTCOME_TONE[col.stage.outcome]}>{col.count}</Badge></span>
                <span className="text-xs font-normal tabular-nums text-muted">{formatCents(col.totalCents)}</span>
              </h2>
              <ul className="space-y-2" aria-label={`Oportunidades em ${col.stage.name}`}>
                {col.opportunities.map((o) => (
                  <li key={o.id}>
                    <Card>
                      <CardBody className="space-y-2 p-3">
                        <div>
                          <p className="text-sm font-medium">{o.title}</p>
                          <Link href={`/app/crm/clientes/${o.account_id}`} className="text-xs text-gold hover:underline">{o.account_name}</Link>
                        </div>
                        <p className="text-xs text-muted">
                          <span className="tabular-nums text-fg">{formatCents(o.amountCents)}</span>
                          {" · "}previsão {formatDate(o.expected_close_on)} · {memberName(members, o.assignee_id, s.userId)}
                        </p>
                        {o.lost_reason ? <p className="text-xs text-danger">Motivo: {o.lost_reason}</p> : null}
                        {access.write ? <CrmStageSelect id={o.id} title={o.title} stageId={o.stage_id} stages={stageOptions} /> : null}
                      </CardBody>
                    </Card>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <div className="space-y-6">
          {access.write ? (
            <Card>
              <CardHeader title="Nova oportunidade" />
              <CardBody>
                {accounts.length ? (
                  <ActionForm action={createOpportunityAction} submitLabel="Criar oportunidade">
                    <Field label="Cliente" htmlFor="op-acc">
                      <Select id="op-acc" name="accountId" required>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
                    </Field>
                    <Field label="Título" htmlFor="op-title"><Input id="op-title" name="title" required maxLength={200} placeholder="Ex.: Implantação do sistema" /></Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Valor (R$)" htmlFor="op-amount"><Input id="op-amount" name="amount" inputMode="decimal" placeholder="0,00" /></Field>
                      <Field label="Previsão" htmlFor="op-close"><Input id="op-close" name="expectedCloseOn" type="date" /></Field>
                    </div>
                    <Field label="Estágio" htmlFor="op-stage">
                      <Select id="op-stage" name="stageId">{stages.filter((st) => st.outcome === "open").map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}</Select>
                    </Field>
                    <Field label="Responsável" htmlFor="op-assignee">
                      <Select id="op-assignee" name="assigneeId" defaultValue={s.userId}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
                    </Field>
                  </ActionForm>
                ) : (
                  <p className="text-sm text-muted">Cadastre um cliente primeiro em <Link className="text-gold hover:underline" href="/app/crm/clientes">Clientes e leads</Link>.</p>
                )}
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Estágios do pipeline" description="A ordem define as colunas. Estágios Ganho e Perdido fecham a oportunidade." />
            <CardBody className="space-y-3">
              <ul className="space-y-2">
                {stages.map((st) => (
                  <li key={st.id} className="flex flex-wrap items-end gap-2 text-sm">
                    {access.write ? (
                      <>
                        <ActionForm action={updateStageAction} submitLabel="Salvar" resetOnSuccess={false} className="flex flex-1 flex-wrap items-end gap-2 [&>button]:h-8">
                          <input type="hidden" name="id" value={st.id} />
                          <Input aria-label={`Nome do estágio ${st.name}`} name="name" defaultValue={st.name} maxLength={60} className="h-8 w-32 flex-1" />
                          <Input aria-label={`Posição do estágio ${st.name}`} name="position" type="number" min={0} max={1000} defaultValue={st.position} className="h-8 w-16" />
                        </ActionForm>
                        <CrmActionButton action={archiveStageAction} fields={{ id: st.id }} variant="ghost" ariaLabel={`Arquivar estágio ${st.name}`}
                          confirm={`Arquivar o estágio “${st.name}”?`}>Arquivar</CrmActionButton>
                      </>
                    ) : <span>{st.position}. {st.name}</span>}
                    <Badge tone={OUTCOME_TONE[st.outcome]}>{st.outcome === "open" ? "em aberto" : st.outcome === "won" ? "ganho" : "perdido"}</Badge>
                  </li>
                ))}
              </ul>
              {access.write ? (
                <ActionForm action={createStageAction} submitLabel="Adicionar estágio" className="flex items-end gap-2">
                  <Field label="Novo estágio" htmlFor="st-new"><Input id="st-new" name="name" required maxLength={60} placeholder="Ex.: Demonstração" /></Field>
                </ActionForm>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function CrmPage() {
  return (
    <>
      <PageHeader title="CRM" description="Pipeline de vendas, clientes e propostas da empresa." />
      <CrmTabs />
      <Suspense fallback={<Skeleton className="h-96" />}><Content /></Suspense>
    </>
  );
}
